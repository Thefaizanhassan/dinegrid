import { describe, expect, it } from 'vitest';
import { CURRENT_ITERATIONS, hashPassword, verifyAgainstDummy, verifyPassword } from './password';

describe('hashPassword / verifyPassword', () => {
  it('produces a self-describing hash that verifies', async () => {
    const stored = await hashPassword('s3cret password');
    expect(stored).toMatch(/^pbkdf2_sha256\$100000\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    expect(await verifyPassword('s3cret password', stored)).toEqual({
      valid: true,
      needsRehash: false,
    });
  });

  it('rejects a wrong password, including case and whitespace differences', async () => {
    const stored = await hashPassword('s3cret password');
    for (const attempt of ['S3cret password', 's3cret password ', '', 's3cret']) {
      expect((await verifyPassword(attempt, stored)).valid).toBe(false);
    }
  });

  it('uses a fresh salt every time', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });

  it('flags hashes made with fewer iterations for upgrade', async () => {
    const weak = await hashPassword('pw', 1_000);
    expect(await verifyPassword('pw', weak)).toEqual({ valid: true, needsRehash: true });
    expect(CURRENT_ITERATIONS).toBe(100_000);
  });

  it.each([
    '',
    'plain-text-password',
    'bcrypt$10$abc$def',
    'pbkdf2_sha256$abc$AAAA$AAAA',
    'pbkdf2_sha256$0$AAAA$AAAA',
    'pbkdf2_sha256$1000$not base64!$AAAA',
    'pbkdf2_sha256$1000$AAAA$AAAA$extra',
  ])('treats malformed stored value %j as invalid', async (stored) => {
    expect(await verifyPassword('anything', stored)).toEqual({ valid: false, needsRehash: false });
  });

  it('dummy verification completes without error', async () => {
    await expect(verifyAgainstDummy('anything')).resolves.toBeUndefined();
  });
});
