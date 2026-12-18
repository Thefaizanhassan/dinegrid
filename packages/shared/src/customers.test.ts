import { describe, expect, it } from 'vitest';
import {
  INDIAN_MOBILE_PATTERN,
  maskPhone,
  normalizeIndianMobile,
  requestOtpSchema,
  verifyOtpSchema,
} from './customers';

describe('Indian mobile numbers', () => {
  it('accepts the ways people type a number and stores one form', () => {
    for (const typed of [
      '9876543210',
      '98765 43210',
      '+91 98765-43210',
      '+919876543210',
      '919876543210',
      '09876543210',
      '(+91) 98765.43210',
    ]) {
      expect(normalizeIndianMobile(typed)).toBe('+919876543210');
    }
    expect(INDIAN_MOBILE_PATTERN.test('+919876543210')).toBe(true);
  });

  it('refuses landlines, short or long numbers, other countries and text', () => {
    for (const typed of [
      '5876543210',
      '987654321',
      '98765432101',
      '+1 9876543210',
      '+4498765432',
      'nine eight',
      '',
      '+91',
    ]) {
      expect(normalizeIndianMobile(typed)).toBeNull();
    }
  });

  it('masks all but the last four digits', () => {
    expect(maskPhone('+919876543210')).toBe('+91 ••••••3210');
  });
});

describe('OTP schemas', () => {
  it('normalises the phone and reports a friendly error', () => {
    expect(requestOtpSchema.parse({ phone: '98765 43210' })).toEqual({ phone: '+919876543210' });
    const bad = requestOtpSchema.safeParse({ phone: '12345' });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.message).toBe('Enter a 10-digit Indian mobile number');
    expect(requestOtpSchema.safeParse({ phone: '9'.repeat(30) }).success).toBe(false);
    expect(requestOtpSchema.safeParse({ phone: '9876543210', tenantId: 'x' }).success).toBe(false);
  });

  it('needs a challenge id and exactly six digits', () => {
    const id = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    expect(verifyOtpSchema.safeParse({ challengeId: id, code: '012345' }).success).toBe(true);
    for (const code of ['12345', '1234567', '12345a', ' 123456', '']) {
      expect(verifyOtpSchema.safeParse({ challengeId: id, code }).success).toBe(false);
    }
    expect(verifyOtpSchema.safeParse({ challengeId: 'x', code: '123456' }).success).toBe(false);
  });
});
