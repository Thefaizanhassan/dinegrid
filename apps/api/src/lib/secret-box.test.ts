import { describe, expect, it } from 'vitest';
import { base64UrlEncode, hmacSha256Hex, hmacSha256Matches, randomBytes } from './crypto';
import { open, seal, secretBoxKey } from './secret-box';

describe('secret box', () => {
  it('seals and opens a secret for its owner only', async () => {
    const key = await secretBoxKey(btoa(String.fromCharCode(...randomBytes(32))));
    expect(key).not.toBeNull();
    if (!key) return;
    const sealed = await seal(key, 'tenant-a', 'rzp-secret-1234');
    expect(sealed).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(sealed).not.toContain('rzp-secret');
    expect(await open(key, 'tenant-a', sealed)).toBe('rzp-secret-1234');
    // Another restaurant, another key or a changed value does not open.
    expect(await open(key, 'tenant-b', sealed)).toBeNull();
    const other = await secretBoxKey(base64UrlEncode(randomBytes(32)));
    if (other) expect(await open(other, 'tenant-a', sealed)).toBeNull();
    expect(await open(key, 'tenant-a', `${sealed.slice(0, -2)}AA`)).toBeNull();
    expect(await open(key, 'tenant-a', 'nonsense')).toBeNull();
  });

  it('has no key when the secret is missing or not 32 bytes', async () => {
    expect(await secretBoxKey(undefined)).toBeNull();
    expect(await secretBoxKey('')).toBeNull();
    expect(await secretBoxKey(btoa('short'))).toBeNull();
    expect(await secretBoxKey('not base64 at all!')).toBeNull();
  });
});

describe('hmac', () => {
  it('matches Razorpay’s signature of order_id|payment_id', async () => {
    // RFC 4231 test case 2.
    expect(await hmacSha256Hex('Jefe', 'what do ya want for nothing?')).toBe(
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    );
    const sig = await hmacSha256Hex('secret', 'order_1|pay_1');
    expect(await hmacSha256Matches('secret', 'order_1|pay_1', sig)).toBe(true);
    expect(await hmacSha256Matches('secret', 'order_1|pay_2', sig)).toBe(false);
    expect(await hmacSha256Matches('other', 'order_1|pay_1', sig)).toBe(false);
    expect(await hmacSha256Matches('secret', 'order_1|pay_1', 'zz')).toBe(false);
  });
});
