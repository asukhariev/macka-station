#!/usr/bin/env python3
"""
Macka stations: one MP3 stream per station, shared by all its listeners.

The main mix (/stream, macka-radio.service) is a separate process and always
runs. A station here costs nothing while nobody listens: the first listener
starts one decoder and one encoder, everyone else joins that same stream, and
it stops LINGER seconds after the last listener leaves.

  GET /s/stations        list for the player
  GET /s/<slug>/stream   audio/mpeg
  GET /s/<slug>/now      {"track", "genres"}; track is null when the station is off
"""

from __future__ import annotations

import json
import os
import random
import socket
import subprocess
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
import psycopg2

AUDIO_DIR = Path(os.getenv("AUDIO_DIR", "/srv/macka/audio"))
DATABASE_URL = os.environ["DATABASE_URL"]
HOST = os.getenv("HOST", "127.0.0.1")
PORT = int(os.getenv("PORT", "8766"))
BITRATE = os.getenv("BITRATE", "320k")
GAIN_DB = float(os.getenv("GAIN_DB", "-4.0"))
MAX_ACTIVE = int(os.getenv("MAX_ACTIVE", "12"))  # stations with listeners at once
LINGER = float(os.getenv("LINGER", "45"))  # survives reconnects and quick switching
FADE = 4.0
PREROLL = 6.0  # produced faster than real time, so a cold station starts quickly
MIN_TRACKS = 5  # a smaller station is listed as "soon"

RATE = 44100
FRAME = 8  # stereo float32
CHUNK = 4096 * FRAME


class Off(Exception):
    """Nobody is listening any more."""


def query(sql: str, args=()):
    conn = psycopg2.connect(DATABASE_URL, connect_timeout=5)
    try:
        with conn.cursor() as cur:
            cur.execute(sql, args)
            return cur.fetchall()
    finally:
        conn.close()


# A station is a mood, the Ukrainian filter, or a set of genres. Tracks with
# low-confidence genres wait for review and stay out of the genre stations.
MEMBERS = """
    SELECT s.slug, t.filename, t.title, t.artist, t.duration_sec,
           ARRAY(SELECT g.name FROM track_genres tg JOIN genres g ON g.id = tg.genre_id
                 WHERE tg.track_id = t.id ORDER BY EXISTS (
                     SELECT 1 FROM station_genres sg WHERE sg.station_slug = s.slug AND sg.genre_id = g.id
                 ) DESC, tg.position) AS genres
    FROM stations s
    JOIN track_meta m ON (s.mood IS NOT NULL AND m.mood = s.mood)
        OR (s.ukrainian AND m.is_ukrainian)
        OR (s.mood IS NULL AND NOT s.ukrainian AND m.confidence <> 'low' AND EXISTS (
              SELECT 1 FROM track_genres tg JOIN station_genres sg ON sg.genre_id = tg.genre_id
              WHERE tg.track_id = m.track_id AND sg.station_slug = s.slug))
    JOIN tracks t ON t.id = m.track_id
    WHERE s.enabled AND lower(t.filename) LIKE '%%.mp3'
"""


class Track:
    def __init__(self, filename, title, artist, duration, genres):
        self.path = AUDIO_DIR / filename
        self.label = f"{artist} – {title}" if artist and title else title or self.path.stem.replace("_", " ")
        self.duration = duration
        self.genres = genres

    def ready(self) -> bool:
        if not self.path.is_file():
            return False
        if not self.duration:
            try:
                self.duration = float(subprocess.check_output(
                    ["ffprobe", "-v", "error", "-show_entries", "format=duration",
                     "-of", "default=nw=1:nk=1", f"file:{self.path}"], timeout=10))
            except (subprocess.SubprocessError, ValueError):
                return False
        return self.duration > 3 * FADE


def decoder(track: Track, start: float, duration: float) -> subprocess.Popen:
    return subprocess.Popen(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin",
         "-ss", f"{start:.3f}", "-t", f"{duration:.3f}", "-i", f"file:{track.path}", "-vn",
         "-af", f"aresample={RATE},volume={GAIN_DB}dB", "-f", "f32le", "-ac", "2", "-ar", str(RATE), "pipe:1"],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)


def decode(track: Track, start: float, duration: float) -> np.ndarray:
    proc = decoder(track, start, duration)
    try:
        data = proc.communicate(timeout=30)[0]
    finally:
        proc.kill()
    out = np.zeros((int(duration * RATE), 2), np.float32)
    got = np.frombuffer(data[: len(data) // FRAME * FRAME], np.float32).reshape(-1, 2)[: len(out)]
    out[: len(got)] = got
    return out


def crossfade(a: Track, b: Track) -> bytes:
    tail, head = decode(a, a.duration - FADE, FADE), decode(b, 0, FADE)
    t = np.linspace(0, np.pi / 2, len(tail), dtype=np.float32)[:, None]
    return np.clip(tail * np.cos(t) + head * np.sin(t), -0.99, 0.99).astype(np.float32).tobytes()


class Station:
    def __init__(self, slug: str):
        self.slug = slug
        self.cond = threading.Condition()
        self.buf: deque[bytes] = deque(maxlen=25)  # 16 KB each, ~10 s at 320k
        self.seq = 0
        self.listeners = 0
        self.idle_since = 0.0
        self.running = False
        self.now: Track | None = None
        self.bag: list[Track] = []
        self.encoder: subprocess.Popen | None = None
        self.deadline = 0.0

    # -- listeners ---------------------------------------------------------
    def join(self) -> bool:
        with ON_AIR, self.cond:
            if not self.running:
                if sum(s.listeners > 0 for s in STATIONS.values()) >= MAX_ACTIVE:
                    return False
                self.running = True
                self.buf.clear()
                threading.Thread(target=self.run, daemon=True, name=self.slug).start()
            self.listeners += 1
            return True

    def leave(self) -> None:
        with self.cond:
            self.listeners -= 1
            self.idle_since = time.monotonic()

    def chunks(self):
        with self.cond:
            want = self.seq - len(self.buf)
        while True:
            with self.cond:
                if not self.cond.wait_for(lambda: self.seq > want, timeout=20):
                    return  # the station is stuck: close, the player reconnects
                first = self.seq - len(self.buf)
                fresh = list(self.buf)[max(0, want - first):]
                want = self.seq
            yield from fresh

    # -- broadcast ---------------------------------------------------------
    def run(self) -> None:
        log(self.slug, "on")
        try:
            while True:
                try:
                    self.play()
                except Off:
                    return
                except Exception as exc:  # bad file, dead encoder, database restart
                    log(self.slug, f"error: {exc!r}")
                    time.sleep(1)
                    self.check_idle()
        except Off:
            pass
        finally:
            log(self.slug, "off")

    def play(self) -> None:
        # Local name: by the time this run cleans up, the next one may own self.encoder.
        enc = self.encoder = subprocess.Popen(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "2",
             "-i", "pipe:0", "-c:a", "libmp3lame", "-b:a", BITRATE, "-flush_packets", "1", "-f", "mp3", "pipe:1"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        threading.Thread(target=self.read_encoder, args=(enc,), daemon=True).start()
        try:
            self.mix()
        finally:
            enc.kill()
            try:
                enc.stdin.close()
            except OSError:
                pass
            enc.wait()

    def mix(self) -> None:
        self.deadline = time.monotonic() - PREROLL
        cur, skip = self.next_track(), 0.0
        while True:
            nxt = self.next_track()
            self.now = cur
            log(self.slug, cur.label)
            mix: list[bytes] = []
            builder = threading.Thread(target=lambda a=cur, b=nxt: mix.append(crossfade(a, b)), daemon=True)
            builder.start()
            body = decoder(cur, skip, cur.duration - FADE - skip)
            try:
                while data := body.stdout.read(CHUNK):
                    self.write(data)
            finally:
                body.kill()
                body.stdout.close()
                body.wait()
            builder.join(60)
            if mix:
                for i in range(0, len(mix[0]), CHUNK):
                    self.write(mix[0][i : i + CHUNK])
            cur, skip = nxt, FADE if mix else 0.0

    def next_track(self) -> Track:
        for _ in range(50):
            if not self.bag:
                last = self.now
                self.bag = [Track(*row[1:]) for row in query(MEMBERS + " AND s.slug = %s", (self.slug,))]
                random.shuffle(self.bag)
                if not self.bag:
                    raise RuntimeError("no tracks")
                if last and len(self.bag) > 1 and self.bag[-1].path == last.path:
                    self.bag.insert(0, self.bag.pop())
            track = self.bag.pop()
            if track.ready():
                return track
        raise RuntimeError("no playable tracks")

    def write(self, data: bytes) -> None:
        self.check_idle()
        self.encoder.stdin.write(data)
        self.deadline += len(data) / FRAME / RATE
        delay = self.deadline - time.monotonic()
        if delay > 0:
            time.sleep(delay)
        elif delay < -PREROLL - 4:  # fell far behind: do not race to catch up
            self.deadline = time.monotonic()

    def check_idle(self) -> None:
        with self.cond:
            if self.listeners == 0 and time.monotonic() - self.idle_since > LINGER:
                # Same lock as join(): a new listener either keeps this run or starts the next one.
                self.running = False
                self.now = None
                raise Off

    def read_encoder(self, enc: subprocess.Popen) -> None:
        while data := enc.stdout.read(16384):
            with self.cond:
                if enc is not self.encoder:
                    return
                self.buf.append(data)
                self.seq += 1
                self.cond.notify_all()


def log(slug: str, text: str) -> None:
    print(f"{slug}: {text}", flush=True)


ON_AIR = threading.Lock()
STATIONS: dict[str, Station] = {}
_list: tuple[float, list[dict]] = (0.0, [])
_list_lock = threading.Lock()


def station_list() -> list[dict]:
    """The list changes only when the database does, so one query a minute is enough."""
    global _list
    with _list_lock:
        if time.monotonic() - _list[0] > 60 or not _list[1]:
            rows = query(f"""SELECT s.slug, s.label, count(x.filename) FROM stations s
                             LEFT JOIN ({MEMBERS}) x ON x.slug = s.slug
                             WHERE s.enabled GROUP BY s.slug, s.label, s.position ORDER BY s.position""")
            items = [{"slug": a, "label": b, "tracks": n, "ready": n >= MIN_TRACKS} for a, b, n in rows]
            with ON_AIR:
                for item in items:
                    STATIONS.setdefault(item["slug"], Station(item["slug"]))
            _list = (time.monotonic(), items)
        return _list[1]


class Handler(BaseHTTPRequestHandler):
    timeout = 30  # a client that stops reading must not hold a station open

    def log_message(self, *args):
        pass

    def send_json(self, data, code: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        try:
            items = station_list()
        except psycopg2.Error as exc:
            log("list", f"error: {exc!r}")
            return self.send_json({"error": "database"}, 503)
        parts = self.path.split("?")[0].strip("/").split("/")
        if parts == ["s", "stations"]:
            return self.send_json([{**i, "listeners": STATIONS[i["slug"]].listeners} for i in items])
        known = {i["slug"] for i in items if i["ready"]}
        if len(parts) != 3 or parts[0] != "s" or parts[1] not in known or parts[2] not in ("now", "stream"):
            return self.send_json({"error": "not found"}, 404)
        station = STATIONS[parts[1]]
        if parts[2] == "now":
            now = station.now
            return self.send_json({"track": now and now.label, "genres": now.genres if now else []})
        self.stream(station)

    def stream(self, station: Station) -> None:
        head = self.command == "HEAD"
        if not head and not station.join():
            return self.send_json({"error": "busy"}, 503)
        try:
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Cache-Control", "no-cache, no-store")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            if head:
                return
            for chunk in station.chunks():
                self.wfile.write(chunk)
        except OSError:
            pass  # the listener left
        finally:
            self.close_connection = True
            if not head:
                station.leave()


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128  # the default of 5 refuses listeners who arrive together


def main() -> None:
    server = Server((HOST, PORT), Handler)
    log("stations", f"listening on {HOST}:{PORT}")
    server.serve_forever()


if __name__ == "__main__":
    main()
