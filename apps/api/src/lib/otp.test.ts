import { describe, expect, it } from 'vitest';
import { devOtpSender, otpHash, otpMatches, otpSenderFor, randomOtpCode } from './otp';

describe('one-time codes', () => {
  it('are six digits, leading zeros kept, and vary', () => {
    const codes = Array.from({ length: 200 }, randomOtpCode);
    for (const code of codes) expect(code).toMatch(/^\d{6}$/);
    expect(new Set(codes).size).toBeGreaterThan(190);
  });

  it('are stored as a hash bound to the challenge', async () => {
    const a = await otpHash('challenge-a', '123456');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(await otpHash('challenge-b', '123456'));
    expect(await otpMatches('challenge-a', '123456', a)).toBe(true);
    expect(await otpMatches('challenge-a', '123457', a)).toBe(false);
    expect(await otpMatches('challenge-b', '123456', a)).toBe(false);
  });
});

describe('OTP_PROVIDER', () => {
  it('is off when empty, and off for a name it does not know', () => {
    expect(otpSenderFor({ APP_ENV: 'local', OTP_PROVIDER: '' })).toBeNull();
    expect(otpSenderFor({ APP_ENV: 'production', OTP_PROVIDER: '  ' })).toBeNull();
    expect(otpSenderFor({ APP_ENV: 'local', OTP_PROVIDER: 'smsx' })).toBeNull();
  });

  it('honours the development sender only in local and test', () => {
    expect(otpSenderFor({ APP_ENV: 'local', OTP_PROVIDER: 'dev' })).toBe(devOtpSender);
    expect(otpSenderFor({ APP_ENV: 'test', OTP_PROVIDER: 'dev' })).toBe(devOtpSender);
    expect(otpSenderFor({ APP_ENV: 'staging', OTP_PROVIDER: 'dev' })).toBeNull();
    expect(otpSenderFor({ APP_ENV: 'production', OTP_PROVIDER: 'dev' })).toBeNull();
  });
});
