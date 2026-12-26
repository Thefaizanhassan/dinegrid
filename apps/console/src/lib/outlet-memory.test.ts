import { describe, expect, it } from 'vitest';
import { chooseOutlet, recallOutlet, rememberOutlet } from './outlet-memory';

function store() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}
const a = { id: 'a' };
const b = { id: 'b' };

describe('chooseOutlet', () => {
  it('opens the outlet in the address before the remembered one', () => {
    expect(chooseOutlet([a, b], 'b', 'a')).toBe(b);
  });
  it('opens the remembered outlet when the address names none', () => {
    expect(chooseOutlet([a, b], null, 'a')).toBe(a);
  });
  it('asks when the address names an outlet this person cannot see', () => {
    expect(chooseOutlet([a, b], 'gone', 'a')).toBeUndefined();
  });
  it('opens the only outlet, and nothing when none is known', () => {
    expect(chooseOutlet([a], null, null)).toBe(a);
    expect(chooseOutlet([a, b], null, null)).toBeUndefined();
    expect(chooseOutlet([], null, 'a')).toBeUndefined();
  });
});

describe('the remembered outlet', () => {
  it('is kept per person and restaurant, and this tab wins over the device', () => {
    const tab = store();
    const device = store();
    rememberOutlet('t1:u1', { id: 'a', label: 'Main (M)', many: true }, [tab, device]);
    rememberOutlet('t1:u1', { id: 'b', label: 'Airport (A)', many: true }, [device]);
    expect(recallOutlet('t1:u1', [tab, device])?.id).toBe('a');
    expect(recallOutlet('t1:u1', [device])?.id).toBe('b');
    expect(recallOutlet('t1:u2', [tab, device])).toBeNull();
  });
  it('ignores an entry it cannot read', () => {
    const broken = { getItem: () => '{', setItem: () => undefined };
    expect(recallOutlet('t1:u1', [broken])).toBeNull();
  });
});
