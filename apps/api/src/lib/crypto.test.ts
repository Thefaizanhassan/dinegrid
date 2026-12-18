import { describe, expect, it } from 'vitest';
import {
  base64UrlDecode,
  base64UrlEncode,
  randomToken,
  sha256Hex,
  timingSafeEqual,
} from './crypto';

describe('crypto helpers', () => {
  it('base64url round-trips every byte value without padding or unsafe characters', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    const encoded = base64UrlEncode(bytes);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(base64UrlDecode(encoded)).toEqual(bytes);
    for (const len of [0, 1, 2, 3]) {
      const b = bytes.slice(0, len);
      expect(base64UrlDecode(base64UrlEncode(b))).toEqual(b);
    }
  });

  it('base64UrlDecode rejects non-base64url input', () => {
    expect(() => base64UrlDecode('ab+c')).toThrow(TypeError);
  });

  it('randomToken is 256-bit and unique', () => {
    const a = randomToken();
    expect(a).toHaveLength(43);
    expect(randomToken()).not.toBe(a);
  });

  it('sha256Hex matches the known digest of "abc"', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('timingSafeEqual compares contents and lengths', () => {
    expect(timingSafeEqual(Uint8Array.of(1, 2), Uint8Array.of(1, 2))).toBe(true);
    expect(timingSafeEqual(Uint8Array.of(1, 2), Uint8Array.of(1, 3))).toBe(false);
    expect(timingSafeEqual(Uint8Array.of(1, 2), Uint8Array.of(1, 2, 3))).toBe(false);
  });
});
