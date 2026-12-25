import { describe, expect, it } from 'vitest';
import { Freshness } from './fresh';

describe('Freshness (D-244)', () => {
  it('returns what was read when nothing changed meanwhile', async () => {
    const fresh = new Freshness();
    fresh.changed();
    expect(await fresh.read(() => Promise.resolve('now'))).toBe('now');
  });

  it('reads again when something newer was shown while the read was under way', async () => {
    const fresh = new Freshness();
    const answers = ['before the feedback', 'after the feedback'];
    let release = () => {};
    const slow = new Promise<void>((resolve) => (release = resolve));
    let reads = 0;
    const result = fresh.read(async () => {
      const answer = answers[reads++];
      if (reads === 1) await slow;
      return answer;
    });
    fresh.changed(); // the guest's feedback was saved and shown
    release();
    expect(await result).toBe('after the feedback');
    expect(reads).toBe(2);
  });

  it('passes a failed read on', async () => {
    await expect(new Freshness().read(() => Promise.reject(new Error('offline')))).rejects.toThrow(
      'offline',
    );
  });
});
