'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppleMusicIcon, Logo, PauseIcon, PlayIcon, SpotifyIcon, YouTubeMusicIcon } from './icons';

const BASE = 'https://macka.agtc.app';
const STREAM_HI = process.env.NEXT_PUBLIC_STREAM_URL ?? `${BASE}/stream`;
const STREAM_LO = process.env.NEXT_PUBLIC_STREAM_LO_URL ?? `${BASE}/stream-lo`;
const NOW_URL = process.env.NEXT_PUBLIC_NOW_URL ?? `${BASE}/now`;

const SERVICES = [
  { name: 'apple music', Icon: AppleMusicIcon, url: (q: string) => `https://music.apple.com/search?term=${q}` },
  { name: 'spotify', Icon: SpotifyIcon, url: (q: string) => `https://open.spotify.com/search/${q}` },
  { name: 'youtube music', Icon: YouTubeMusicIcon, url: (q: string) => `https://music.youtube.com/search?q=${q}` },
];

// "/now" sends one string: "Artist - Title". Some file names also start with a
// track number ("13 - beatvadda - dafunk"), which breaks the search.
function parseTrack(raw: string) {
  const sep = /\s+[-–—]\s+/;
  const unnumbered = raw.replace(/^\d{1,3}\s*[-.]\s*/, '');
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
  const isLoRef = useRef(false);
  const userPaused = useRef(true);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTime = useRef(0);

  const [on, setOn] = useState(false);
  const [isLight, setIsLight] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('macka-theme') === 'light';
  });
  const [isLo, setIsLo] = useState(false);
  const [track, setTrack] = useState('—');
  const [status, setStatus] = useState('macka station');
  const [mindful, setMindful] = useState(false);

  useEffect(() => {
    isLoRef.current = isLo;
  }, [isLo]);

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
    fetch(NOW_URL)
      .then(r => r.json())
      .then((d: { track?: string; mindful?: boolean }) => {
        setTrack(d.track ?? '—');
        setMindful(!!d.mindful);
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
      el.src = isLoRef.current ? STREAM_LO : STREAM_HI;
      el.load();
      el.play().catch(() => {});
    }, delay);
  }, []);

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

    userPaused.current = false;
    setOn(true);
    setupAudio();
    if (audioCtx.current?.state === 'suspended') audioCtx.current.resume().catch(() => {});
    el.src = isLoRef.current ? STREAM_LO : STREAM_HI;
    el.load();
    el.play().catch(() => {});
    setStatus('connecting...');
  }, [setupAudio]);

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

    pollNow();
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
        <button
          className="ctrl-btn"
          title="hi / lo quality"
          aria-label={`Stream quality: ${isLo ? 'low' : 'high'}`}
          onClick={() => {
            const next = !isLoRef.current;
            setIsLo(next);
            if (onRef.current && playerRef.current) {
              playerRef.current.src = next ? STREAM_LO : STREAM_HI;
              playerRef.current.play().catch(() => {});
            }
          }}
        >
          {isLo ? 'lo' : 'hi'}
        </button>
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
          <p id="status">{status}</p>
        </div>

        <button id="play-btn" onClick={toggle} aria-label={on ? 'Pause' : 'Play'}>
          {on ? <PauseIcon /> : <PlayIcon />}
        </button>

        <nav id="services" aria-label="Find this track in" className={known && !mindful ? '' : 'hidden'}>
          {SERVICES.map(({ name, Icon, url }) => (
            <a key={name} href={url(query)} target="_blank" rel="noopener noreferrer" title={`find in ${name}`}>
              <Icon />
              <span>{name}</span>
            </a>
          ))}
        </nav>
      </section>
    </main>
  );
}
