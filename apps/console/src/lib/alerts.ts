import { ORDER_WAIT_ALERT_MS, type OrderDto } from '@dinegrid/shared';

/**
 * Alerts on the counter screen (Task 3.2): a chime and a highlight when an order arrives
 * that staff must confirm, the waiting count in the browser tab, and a reminder chime while
 * an order has waited too long. The helpers here are pure so they can be tested; the chime
 * itself uses the Web Audio API, which browsers only start after a click on the page.
 */

/** While an order waits too long, the reminder chime sounds at most this often. */
export const REMINDER_INTERVAL_MS = 60_000;

/** How long a newly arrived order stays highlighted. */
export const FRESH_HIGHLIGHT_MS = 8_000;

/** Where the counter screen remembers that sound is on, per browser. */
export const SOUND_STORAGE_KEY = 'dinegrid.counter.sound';

/**
 * Orders in `current` that were not in the previous list. The first load (no previous
 * list) brings nothing new: orders already waiting when the screen opens do not chime.
 */
export function arrivedOrders(previous: readonly string[] | null, current: readonly OrderDto[]) {
  if (previous === null) return [];
  const seen = new Set(previous);
  return current.filter((o) => !seen.has(o.id));
}

/** Orders that have waited longer than the alert limit. */
export function overdueOrders(
  orders: readonly OrderDto[],
  now: number,
  limitMs: number = ORDER_WAIT_ALERT_MS,
) {
  return orders.filter((o) => now - o.placedAt >= limitMs);
}

/** Whether the reminder chime is due: something waits too long and it last sounded long ago. */
export function reminderDue(overdue: number, lastReminderAt: number | null, now: number): boolean {
  if (overdue === 0) return false;
  return lastReminderAt === null || now - lastReminderAt >= REMINDER_INTERVAL_MS;
}

/** The browser tab's title, with the number of orders waiting in front of it. */
export function counterTitle(waiting: number, base = 'Counter · DineGrid'): string {
  if (waiting === 0) return base;
  return `(${waiting}) ${waiting === 1 ? 'New order' : 'New orders'} · ${base}`;
}

/** Reads the saved sound choice; storage may be blocked (private mode), so failures mean off. */
export function soundSaved(storage: Pick<Storage, 'getItem'> | undefined): boolean {
  try {
    return storage?.getItem(SOUND_STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

export function saveSound(storage: Pick<Storage, 'setItem'> | undefined, on: boolean) {
  try {
    storage?.setItem(SOUND_STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // Not remembered; it still works until the page is closed.
  }
}

type Tone = { frequency: number; startS: number; lengthS: number };

/** Two rising notes for a new order; three short notes for an order that waits too long. */
export const CHIMES: Record<'arrived' | 'reminder', readonly Tone[]> = {
  arrived: [
    { frequency: 880, startS: 0, lengthS: 0.18 },
    { frequency: 1320, startS: 0.2, lengthS: 0.3 },
  ],
  reminder: [
    { frequency: 660, startS: 0, lengthS: 0.12 },
    { frequency: 660, startS: 0.18, lengthS: 0.12 },
    { frequency: 660, startS: 0.36, lengthS: 0.12 },
  ],
};

/**
 * Plays chimes through one AudioContext. `unlock()` must run in a click handler: browsers
 * keep audio suspended until the person has interacted with the page.
 */
export function createChimePlayer() {
  let context: AudioContext | null = null;

  function ensure(): AudioContext | null {
    if (typeof window === 'undefined' || typeof window.AudioContext === 'undefined') return null;
    context ??= new window.AudioContext();
    return context;
  }

  return {
    /** Whether this browser can play the chime at all. */
    supported: () => typeof window !== 'undefined' && typeof window.AudioContext !== 'undefined',
    async unlock(): Promise<boolean> {
      const ctx = ensure();
      if (!ctx) return false;
      if (ctx.state === 'suspended') await ctx.resume();
      return ctx.state === 'running';
    },
    play(kind: keyof typeof CHIMES) {
      const ctx = context;
      if (!ctx || ctx.state !== 'running') return false;
      const start = ctx.currentTime;
      for (const tone of CHIMES[kind]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = tone.frequency;
        const at = start + tone.startS;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.3, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + tone.lengthS);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + tone.lengthS + 0.02);
      }
      return true;
    },
    close() {
      void context?.close();
      context = null;
    },
  };
}
