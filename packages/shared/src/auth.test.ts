import { describe, expect, it } from 'vitest';
import { changePasswordSchema, emailSchema, loginSchema, phoneE164Schema } from './auth';

describe('emailSchema', () => {
  it('normalises case and whitespace', () => {
    expect(emailSchema.parse('  Owner@SpiceGarden.IN ')).toBe('owner@spicegarden.in');
  });

  it.each(['', 'owner', 'owner@', '@x.com', `${'a'.repeat(250)}@x.com`])('rejects %j', (v) => {
    expect(emailSchema.safeParse(v).success).toBe(false);
  });
});

describe('loginSchema', () => {
  it('accepts any non-empty password (policy applies only when choosing one)', () => {
    expect(loginSchema.safeParse({ email: 'a@b.co', password: 'short' }).success).toBe(true);
    expect(loginSchema.safeParse({ email: 'a@b.co', password: '' }).success).toBe(false);
  });
});

describe('changePasswordSchema', () => {
  it('enforces length limits on the new password only', () => {
    const base = { currentPassword: 'x' };
    expect(changePasswordSchema.safeParse({ ...base, newPassword: '123456789' }).success).toBe(
      false,
    );
    expect(changePasswordSchema.safeParse({ ...base, newPassword: '1234567890' }).success).toBe(
      true,
    );
    expect(changePasswordSchema.safeParse({ ...base, newPassword: 'x'.repeat(129) }).success).toBe(
      false,
    );
  });

  it('keeps spaces in passwords', () => {
    const parsed = changePasswordSchema.parse({
      currentPassword: 'x',
      newPassword: '  padded pass  ',
    });
    expect(parsed.newPassword).toBe('  padded pass  ');
  });
});

describe('phoneE164Schema', () => {
  it.each(['+919876543210', '+14155550123'])('accepts %s', (v) => {
    expect(phoneE164Schema.parse(v)).toBe(v);
  });
  it.each(['9876543210', '+0919876543', '+91 98765 43210', '+91987654321012345'])(
    'rejects %s',
    (v) => {
      expect(phoneE164Schema.safeParse(v).success).toBe(false);
    },
  );
});
