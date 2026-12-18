import { describe, expect, it } from 'vitest';
import {
  FONT_FAMILIES,
  FONT_STACKS,
  MEDIA_RULES,
  updateProfileSchema,
  WEBSITE_URL,
} from './profile';

describe('updateProfileSchema', () => {
  it('normalises colours and emails and needs a version plus one change', () => {
    expect(
      updateProfileSchema.parse({ version: 3, primaryColor: ' #a1b2c3 ', contactEmail: 'A@B.CO' }),
    ).toEqual({
      version: 3,
      primaryColor: '#A1B2C3',
      contactEmail: 'a@b.co',
    });
    expect(updateProfileSchema.safeParse({ version: 3 }).success).toBe(false);
    expect(updateProfileSchema.safeParse({ description: 'x' }).success).toBe(false);
    expect(updateProfileSchema.parse({ version: 0, websiteUrl: null }).websiteUrl).toBeNull();
  });

  it('accepts only http(s) web addresses', () => {
    for (const ok of [
      'https://spicegarden.in',
      'http://a.b.co/menu?x=1',
      'https://x.example.com:8443/p',
    ]) {
      expect(WEBSITE_URL.test(ok), ok).toBe(true);
    }
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,x',
      'https://localhost',
      'https://a.b/<script>',
      'ftp://a.b',
      'a.b',
    ]) {
      expect(WEBSITE_URL.test(bad), bad).toBe(false);
    }
  });
});

describe('branding constants', () => {
  it('has a font stack for every font and sane image rules', () => {
    for (const f of FONT_FAMILIES) expect(FONT_STACKS[f]).toBeTruthy();
    for (const r of Object.values(MEDIA_RULES)) {
      expect(r.minWidth).toBeLessThan(r.maxWidth);
      expect(r.maxBytes).toBeLessThanOrEqual(10 * 1024 * 1024); // the media_assets CHECK
    }
  });
});
