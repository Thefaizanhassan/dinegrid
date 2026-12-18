import { ORDER_WAIT_ALERT_MS, type OrderDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import {
  arrivedOrders,
  CHIMES,
  counterTitle,
  overdueOrders,
  REMINDER_INTERVAL_MS,
  reminderDue,
  saveSound,
  SOUND_STORAGE_KEY,
  soundSaved,
} from './alerts';

const order = (id: string, placedAt = 0) => ({ id, placedAt }) as OrderDto;

describe('arrivedOrders', () => {
  it('finds orders that were not on the screen before', () => {
    expect(arrivedOrders(['a'], [order('a'), order('b')]).map((o) => o.id)).toEqual(['b']);
    expect(arrivedOrders(['a', 'b'], [order('b')])).toEqual([]);
  });

  it('does not chime for orders already waiting when the screen opens', () => {
    expect(arrivedOrders(null, [order('a'), order('b')])).toEqual([]);
  });
});

describe('overdueOrders and reminderDue', () => {
  const now = 10 * ORDER_WAIT_ALERT_MS;
  it('flags orders from the alert limit on', () => {
    const list = [
      order('old', now - ORDER_WAIT_ALERT_MS),
      order('new', now - ORDER_WAIT_ALERT_MS + 1),
    ];
    expect(overdueOrders(list, now).map((o) => o.id)).toEqual(['old']);
    expect(overdueOrders(list, now, 1).map((o) => o.id)).toEqual(['old', 'new']);
  });

  it('reminds at most once a minute, and only while something waits too long', () => {
    expect(reminderDue(0, null, now)).toBe(false);
    expect(reminderDue(1, null, now)).toBe(true);
    expect(reminderDue(2, now - REMINDER_INTERVAL_MS + 1, now)).toBe(false);
    expect(reminderDue(2, now - REMINDER_INTERVAL_MS, now)).toBe(true);
  });
});

describe('counterTitle', () => {
  it('puts the waiting count in the tab', () => {
    expect(counterTitle(0)).toBe('Counter · DineGrid');
    expect(counterTitle(1)).toBe('(1) New order · Counter · DineGrid');
    expect(counterTitle(4, 'X')).toBe('(4) New orders · X');
  });
});

describe('the sound choice', () => {
  it('is remembered, and blocked storage means off', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    expect(soundSaved(storage)).toBe(false);
    saveSound(storage, true);
    expect(store.get(SOUND_STORAGE_KEY)).toBe('on');
    expect(soundSaved(storage)).toBe(true);
    saveSound(storage, false);
    expect(soundSaved(storage)).toBe(false);

    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(soundSaved(blocked)).toBe(false);
    expect(() => saveSound(blocked, true)).not.toThrow();
    expect(soundSaved(undefined)).toBe(false);
  });
});

describe('chimes', () => {
  it('are short and audible', () => {
    for (const tones of Object.values(CHIMES)) {
      expect(tones.length).toBeGreaterThan(0);
      const end = Math.max(...tones.map((t) => t.startS + t.lengthS));
      expect(end).toBeLessThan(1);
      for (const t of tones) expect(t.frequency).toBeGreaterThanOrEqual(200);
    }
  });
});
