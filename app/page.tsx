'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppleMusicIcon, ChevronIcon, CloseIcon, Logo, PauseIcon, PlayIcon, SpotifyIcon, YouTubeMusicIcon } from './icons';

const BASE = 'https://macka.agtc.app';
const STREAM = process.env.NEXT_PUBLIC_STREAM_URL ?? `${BASE}/stream`;
const NOW_URL = process.env.NEXT_PUBLIC_NOW_URL ?? `${BASE}/now`;
const STATIONS_URL = process.env.NEXT_PUBLIC_STATIONS_URL ?? `${BASE}/s`;

// The main mix is the empty slug. The other stations come from the server and
// start there when the first listener joins.
type Station = { slug: string; label: string; ready: boolean };
const EVERYTHING: Station = { slug: '', label: 'everything', ready: true };
const streamUrl = (slug: string) => (slug ? `${STATIONS_URL}/${slug}/stream` : STREAM);
const nowUrl = (slug: string) => (slug ? `${STATIONS_URL}/${slug}/now` : NOW_URL);

const SERVICES = [
  { name: 'apple music', Icon: AppleMusicIcon, url: (q: string) => `https://music.apple.com/search?term=${q}` },
  { name: 'spotify', Icon: SpotifyIcon, url: (q: string) => `https://open.spotify.com/search/${q}` },
  { name: 'youtube music', Icon: YouTubeMusicIcon, url: (q: string) => `https://music.youtube.com/search?q=${q}` },
];

// "/now" sends one string: "Artist - Title". Some file names also start with a
// track number ("13 - beatvadda - dafunk") or "Various Artists", which break the search.
function parseTrack(raw: string) {
  const sep = /\s+[-–—]\s+/;
  const unnumbered = raw.replace(/^\d{1,3}\s*[-.]\s*/, '').replace(/^various artists\s+[-–—]\s+/i, '');
  const text = (sep.test(unnumbered) ? unnumbered : raw).trim();
  const m = sep.exec(text);
  if (!m) return { artist: '', title: text };
  return { artist: text.slice(0, m.index), title: text.slice(m.index + m[0].length) };
}

export default function MackaPage() {
  const playerRef = useRef<HTMLAudioElement | null>(null);
  const audioCtx = useRef<AudioContext | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const onRef = useRef(false);
  const userPaused = useRef(true);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTime = useRef(0);
  const stationRef = useRef('');
  const pickerRef = useRef<HTMLDialogElement | null>(null);

  const [on, setOn] = useState(false);
  const [isLight, setIsLight] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('macka-theme') === 'light';
  });
  const [track, setTrack] = useState('—');
  const [status, setStatus] = useState('macka station');
  const [mindful, setMindful] = useState(false);
  const [genre, setGenre] = useState('');
  const [station, setStation] = useState('');
  const [stations, setStations] = useState<Station[]>([EVERYTHING]);

  useEffect(() => {
    onRef.current = on;
  }, [on]);

  useEffect(() => {
    document.documentElement.classList.toggle('light', isLight);
    document.documentElement.style.background = isLight ? '#fff' : '#000';
    document.body.classList.toggle('light', isLight);
    document.body.style.background = isLight ? '#fff' : '#000';
    localStorage.setItem('macka-theme', isLight ? 'light' : 'dark');
  }, [isLight]);

  const setupAudio = useCallback(() => {
    if (audioCtx.current) return;
    audioCtx.current = new AudioContext();
  }, []);

  const pollNow = useCallback(() => {
    const slug = stationRef.current;
    fetch(nowUrl(slug))
      .then(r => r.json())
      .then((d: { track?: string | null; mindful?: boolean; genres?: string[] }) => {
        if (slug !== stationRef.current) return;
        setTrack(d.track ?? '—');
        setMindful(!!d.mindful);
        setGenre(d.genres?.[0] ?? '');
      })
      .catch(() => {});
  }, []);

  const reconnect = useCallback((delay = 1200) => {
    if (userPaused.current) return;
    if (reconnectTimer.current) return;
    setOn(true);
    setStatus('reconnecting...');
    reconnectTimer.current = setTimeout(() => {
      reconnectTimer.current = null;
      const el = playerRef.current;
      if (!el || userPaused.current) return;
      if (audioCtx.current?.state === 'suspended') audioCtx.current.resume().catch(() => {});
      el.src = streamUrl(stationRef.current);
      el.load();
      el.play().catch(() => {});
    }, delay);
  }, []);

  const start = useCallback(() => {
    const el = playerRef.current;
    if (!el) return;
    userPaused.current = false;
    if (reconnectTimer.current) {
      clearTimeout(reconnectTimer.current);
      reconnectTimer.current = null;
    }
    setOn(true);
    setupAudio();
    if (audioCtx.current?.state === 'suspended') audioCtx.current.resume().catch(() => {});
    el.src = streamUrl(stationRef.current);
    el.load();
    el.play().catch(() => {});
    setStatus('connecting...');
  }, [setupAudio]);

  const pick = useCallback(
    (slug: string) => {
      pickerRef.current?.close();
      if (slug !== stationRef.current) {
        stationRef.current = slug;
        localStorage.setItem('macka-station', slug);
        setStation(slug);
        setTrack('—');
        setGenre('');
        setMindful(false);
        pollNow();
      } else if (onRef.current) {
        return;
      }
      start();
    },
    [pollNow, start],
  );

  const openPicker = () => {
    pickerRef.current?.showModal();
    pickerRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  };

  const toggle = useCallback(() => {
    const el = playerRef.current;
    if (!el) return;

    const reallyPlaying = !el.paused && !el.error && el.readyState >= 2;
    if (onRef.current && reallyPlaying) {
      userPaused.current = true;
      if (reconnectTimer.current) {
        clearTimeout(reconnectTimer.current);
        reconnectTimer.current = null;
      }
      setOn(false);
      setStatus('paused');
      el.pause();
      el.src = '';
      el.load();
      return;
    }

    start();
  }, [start]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.key !== ' ') return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || tag === 'TEXTAREA' || t?.isContentEditable) return;
      e.preventDefault();
      if (!e.repeat) toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);

  useEffect(() => {
    const el = document.createElement('audio');
    el.preload = 'none';
    el.crossOrigin = 'anonymous';
    playerRef.current = el;

    el.addEventListener('playing', () => {
      setStatus('live');
      pollNow();
      if (reconnectTimer.current) {
        clearTimeout(reconnectTimer.current);
        reconnectTimer.current = null;
      }
    });
    el.addEventListener('ended', () => {
      if (!userPaused.current) reconnect(700);
    });
    el.addEventListener('error', () => {
      if (!userPaused.current) reconnect(1500);
    });
    el.addEventListener('stalled', () => {
      setStatus('buffering...');
      if (!userPaused.current) reconnect(6000);
    });
    el.addEventListener('waiting', () => {
      setStatus('buffering...');
      if (!userPaused.current) reconnect(6000);
    });

    // Until the server has stations, this fails and the player stays a one-station player.
    fetch(`${STATIONS_URL}/stations`)
      .then(r => r.json())
      .then((list: Station[]) => {
        setStations([EVERYTHING, ...list]);
        const saved = localStorage.getItem('macka-station');
        if (saved && !onRef.current && list.some(x => x.slug === saved && x.ready)) {
          stationRef.current = saved;
          setStation(saved);
          setTrack('—');
        }
      })
      .catch(() => {})
      .finally(pollNow);
    pollRef.current = setInterval(pollNow, 5000);

    return () => {
      el.pause();
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [pollNow, reconnect]);

  useEffect(() => {
    const iv = setInterval(() => {
      const el = playerRef.current;
      if (!el || userPaused.current || el.paused) return;
      if (el.currentTime === lastTime.current) reconnect(0);
      lastTime.current = el.currentTime;
    }, 4000);
    return () => clearInterval(iv);
  }, [reconnect]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== 'visible' || userPaused.current) return;
      if (audioCtx.current?.state === 'suspended') audioCtx.current.resume().catch(() => {});
      const el = playerRef.current;
      if (!el || el.paused || el.readyState < 2) reconnect(0);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [reconnect]);

  const known = !!track && track !== '—';
  const { artist, title } = mindful ? { artist: '', title: track } : parseTrack(track);
  const query = encodeURIComponent(`${artist} ${title}`.trim());

  return (
    <main id="app-shell">
      <header id="top-bar">
        {stations.length > 1 && (
          <button id="station-btn" aria-haspopup="dialog" onClick={openPicker}>
            {stations.find(x => x.slug === station)?.label}
            <ChevronIcon />
          </button>
        )}
        <button
          className="ctrl-btn"
          title="light / dark"
          aria-label="Switch light / dark theme"
          onClick={() => setIsLight(v => !v)}
        >
          <span id="theme-dot" />
        </button>
      </header>

      <div id="logo-area">
        <Logo />
      </div>

      <section id="player">
        <div id="now-playing">
          {known && (
            <>
              <p id="title" className={mindful ? 'intermission' : ''} title={title}>
                {title}
              </p>
              {artist && <p id="artist">{artist}</p>}
            </>
          )}
          <p id="status">{status === 'live' && genre ? `live · ${genre}` : status}</p>
        </div>

        <button id="play-btn" onClick={toggle} aria-label={on ? 'Pause' : 'Play'}>
          {on ? <PauseIcon /> : <PlayIcon />}
        </button>

        <nav id="services" aria-label="Find this track in" className={known && !mindful ? '' : 'hidden'}>
          <span>find in</span>
          {SERVICES.map(({ name, Icon, url }) => (
            <a
              key={name}
              href={url(query)}
              target="_blank"
              rel="noopener noreferrer"
              title={name}
              aria-label={`Find in ${name}`}
            >
              <Icon />
            </a>
          ))}
        </nav>
      </section>

      <dialog id="picker" ref={pickerRef} aria-label="Stations">
        <header>
          <span>stations</span>
          <button className="ctrl-btn" aria-label="Close" onClick={() => pickerRef.current?.close()}>
            <CloseIcon />
          </button>
        </header>
        <ul>
          {stations.map(({ slug, label, ready }) => (
            <li key={slug}>
              <button disabled={!ready} aria-current={slug === station} onClick={() => pick(slug)}>
                {label}
                {!ready && <small>soon</small>}
                {slug === station && on && <small>{status}</small>}
              </button>
            </li>
          ))}
        </ul>
      </dialog>
    </main>
  );
}
