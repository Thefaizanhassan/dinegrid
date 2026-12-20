import { describe, expect, it } from 'vitest';
import { copyText } from './copy';

describe('copyText', () => {
  it('uses the Clipboard API when it works', async () => {
    const written: string[] = [];
    const ok = await copyText('https://x', {
      clipboard: { writeText: async (t) => void written.push(t) },
      fallback: () => {
        throw new Error('not used');
      },
    });
    expect(ok).toBe(true);
    expect(written).toEqual(['https://x']);
  });

  it('falls back when the Clipboard API is missing or refused', async () => {
    const fallen: string[] = [];
    const fallback = (t: string) => (fallen.push(t), true);
    expect(await copyText('a', { clipboard: undefined, fallback })).toBe(true);
    expect(
      await copyText('b', {
        clipboard: { writeText: () => Promise.reject(new Error('NotAllowedError')) },
        fallback,
      }),
    ).toBe(true);
    expect(fallen).toEqual(['a', 'b']);
  });

  it('reports failure when nothing could copy', async () => {
    expect(await copyText('c', { clipboard: undefined, fallback: () => false })).toBe(false);
    expect(
      await copyText('d', {
        clipboard: undefined,
        fallback: () => {
          throw new Error('no document');
        },
      }),
    ).toBe(false);
  });
});
