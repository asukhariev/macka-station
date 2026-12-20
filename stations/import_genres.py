#!/usr/bin/env python3
"""Create the genre tables and load genres.json. Safe to run again.

Everything happens in one transaction. Tracks with a genre set by hand
(confirmed_by = 'manual') keep it.
"""

import json
import os
import sys
import unicodedata
from pathlib import Path

import psycopg2
from psycopg2.extras import execute_values

HERE = Path(__file__).parent
nfc = lambda s: unicodedata.normalize("NFC", s)

data = json.loads((HERE / "genres.json").read_text(encoding="utf-8"))
conn = psycopg2.connect(os.environ["DATABASE_URL"])
with conn, conn.cursor() as cur:
    cur.execute((HERE / "schema.sql").read_text())

    names = sorted({g for t in data["tracks"] for g in t["genres"]} | {g for s in data["stations"] for g in s["genres"]})
    execute_values(cur, "INSERT INTO genres (name) VALUES %s ON CONFLICT DO NOTHING", [(n,) for n in names])
    cur.execute("SELECT name, id FROM genres")
    genre = dict(cur.fetchall())

    for pos, s in enumerate(data["stations"], 1):
        cur.execute(
            """INSERT INTO stations (slug, label, position, mood, ukrainian) VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (slug) DO UPDATE SET label = EXCLUDED.label, position = EXCLUDED.position,
                   mood = EXCLUDED.mood, ukrainian = EXCLUDED.ukrainian""",
            (s["slug"], s["label"], pos, s.get("mood"), s.get("ukrainian", False)))
        cur.execute("DELETE FROM station_genres WHERE station_slug = %s", (s["slug"],))
        if s["genres"]:
            execute_values(cur, "INSERT INTO station_genres VALUES %s", [(s["slug"], genre[g]) for g in s["genres"]])

    cur.execute("SELECT filename, id FROM tracks")
    ids = {nfc(f): i for f, i in cur.fetchall()}
    cur.execute("SELECT DISTINCT track_id FROM track_genres WHERE confirmed_by = 'manual'")
    manual = {i for (i,) in cur.fetchall()}
    found = [(ids[nfc(t["file"])], t) for t in data["tracks"] if nfc(t["file"]) in ids]
    found = [(i, t) for i, t in found if i not in manual]
    if not found and not manual:
        sys.exit("No track in the database matches genres.json; nothing was changed.")

    if found:
        cur.execute("DELETE FROM track_genres WHERE track_id = ANY(%s)", ([i for i, _ in found],))
        execute_values(cur, "INSERT INTO track_genres (track_id, genre_id, position, confirmed_by) VALUES %s",
                       [(i, genre[g], n, t["confirmed_by"]) for i, t in found for n, g in enumerate(t["genres"], 1)])
        execute_values(cur, """INSERT INTO track_meta (track_id, mood, bpm, is_ukrainian, confidence) VALUES %s
                               ON CONFLICT (track_id) DO UPDATE SET mood = EXCLUDED.mood, bpm = EXCLUDED.bpm,
                                   confidence = EXCLUDED.confidence,
                                   is_ukrainian = COALESCE(track_meta.is_ukrainian, EXCLUDED.is_ukrainian)""",
                       [(i, t["mood"], t["bpm"], t["ukrainian"], t["confidence"]) for i, t in found])
    print(f"{len(found)} tracks labelled, {len(manual)} kept by hand, "
          f"{len(ids) - len(found) - len(manual)} tracks in the database have no genres yet")
conn.close()
