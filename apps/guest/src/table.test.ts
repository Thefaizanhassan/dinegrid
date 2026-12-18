import { describe, expect, it } from 'vitest';
import { endedMessage, peopleAtTable, peopleCount, secondsUntil } from './table';

describe('table helpers', () => {
  it('lists the people at the table, you first', () => {
    expect(peopleAtTable([{ guestNumber: 1, displayName: null, isYou: true }])).toBe('You');
    expect(
      peopleAtTable([
        { guestNumber: 1, displayName: 'Ravi', isYou: false },
        { guestNumber: 2, displayName: 'Asha', isYou: true },
        { guestNumber: 3, displayName: null, isYou: false },
      ]),
    ).toBe('You (Asha), Ravi and Guest 3');
    expect(
      peopleAtTable([
        { guestNumber: 1, displayName: null, isYou: true },
        { guestNumber: 4, displayName: null, isYou: false },
      ]),
    ).toBe('You and Guest 4');
  });

  it('counts people', () => {
    expect(peopleCount(1)).toBe('1 person');
    expect(peopleCount(3)).toBe('3 people');
  });

  it('explains every way a visit ends', () => {
    for (const reason of ['session_closed', 'expired', 'moved', 'left'] as const) {
      expect(endedMessage(reason)).toMatch(/\w/);
    }
    expect(endedMessage('session_closed')).toMatch(/closed/);
  });

  it('counts whole seconds until a time, never below zero', () => {
    expect(secondsUntil(30_000, 0)).toBe(30);
    expect(secondsUntil(30_000, 29_001)).toBe(1);
    expect(secondsUntil(30_000, 30_000)).toBe(0);
    expect(secondsUntil(30_000, 45_000)).toBe(0);
  });
});
