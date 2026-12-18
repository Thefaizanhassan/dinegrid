import { useCallback, useEffect, useState } from 'react';

/** Short tones made with Web Audio: no sound files to download. Muting is remembered. */
export type Sfx = 'tap' | 'move' | 'roll' | 'good' | 'bad' | 'win';
export type Play = (sfx: Sfx) => void;

const TONES: Record<Sfx, readonly [hz: number, seconds: number, OscillatorType, slide?: number]> = {
  tap: [520, 0.05, 'triangle'],
  move: [380, 0.06, 'sine'],
  roll: [220, 0.12, 'square', 1.6],
  good: [660, 0.12, 'triangle', 1.5],
  bad: [240, 0.2, 'sawtooth', 0.6],
  win: [523, 0.35, 'triangle', 2],
};
const KEY = 'dinegrid.games.muted';
let ctx: AudioContext | null = null;

function tone(sfx: Sfx) {
  if (document.hidden || typeof AudioContext === 'undefined') return;
  try {
    ctx ??= new AudioContext();
    const [hz, seconds, type, slide] = TONES[sfx];
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(hz, now);
    if (slide) osc.frequency.exponentialRampToValueAtTime(hz * slide, now + seconds);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + seconds);
  } catch {
    // Sound is a nicety; a browser that refuses it just stays quiet.
  }
}

function storedMuted(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function useSound(): { muted: boolean; toggle: () => void; play: Play } {
  const [muted, setMuted] = useState(storedMuted);
  const toggle = useCallback(() => {
    setMuted((m) => {
      try {
        localStorage.setItem(KEY, m ? '0' : '1');
      } catch {
        // Not remembered, still switched for now.
      }
      return !m;
    });
  }, []);
  const play = useCallback((sfx: Sfx) => (muted ? undefined : tone(sfx)), [muted]);
  return { muted, toggle, play };
}

/** False while the browser tab is hidden: games stop their clocks then. */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const on = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return visible;
}

/** Runs `tick` every `ms` while `running`. */
export function useInterval(tick: () => void, ms: number, running: boolean) {
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(tick, ms);
    return () => window.clearInterval(id);
  }, [tick, ms, running]);
}

/** A best score kept on this phone only. */
export function useBest(game: string): [number, (score: number) => void] {
  const key = `dinegrid.games.best.${game}`;
  const [best, setBest] = useState(() => {
    try {
      return Number(localStorage.getItem(key)) || 0;
    } catch {
      return 0;
    }
  });
  const offer = useCallback(
    (score: number) =>
      setBest((b) => {
        if (score <= b) return b;
        try {
          localStorage.setItem(key, String(score));
        } catch {
          // Kept for this visit only.
        }
        return score;
      }),
    [key],
  );
  return [best, offer];
}

/** Swipe directions on an element, for touch play. */
export function swipeHandlers(onSwipe: (dir: 'up' | 'down' | 'left' | 'right') => void) {
  let start: { x: number; y: number } | null = null;
  return {
    onPointerDown: (e: React.PointerEvent) => {
      start = { x: e.clientX, y: e.clientY };
    },
    onPointerUp: (e: React.PointerEvent) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      start = null;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
      onSwipe(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up');
    },
  };
}

export const ARROWS: Record<string, 'up' | 'down' | 'left' | 'right'> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  w: 'up',
  s: 'down',
  a: 'left',
  d: 'right',
};
