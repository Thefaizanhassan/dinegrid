import { describe, expect, it } from 'vitest';
import { parseSocialUrl, socialLinksSchema } from './social';

describe('social media links (D-254)', () => {
  it('accepts a page on the platform and completes it to https', () => {
    for (const [platform, typed, url] of [
      ['instagram', 'https://www.instagram.com/dinegrid/', 'https://www.instagram.com/dinegrid/'],
      ['instagram', '  instagram.com/dinegrid ', 'https://instagram.com/dinegrid'],
      ['facebook', 'http://M.Facebook.com/DineGrid#about', 'https://m.facebook.com/DineGrid'],
      [
        'facebook',
        'https://www.facebook.com/profile.php?id=100063',
        'https://www.facebook.com/profile.php?id=100063',
      ],
      ['linkedin', 'in.linkedin.com/company/dinegrid', 'https://in.linkedin.com/company/dinegrid'],
    ] as const) {
      expect(parseSocialUrl(platform, typed)).toEqual({ url });
    }
  });

  it('refuses other sites, look-alikes, scripts, sign-in details, ports and bare home pages', () => {
    for (const [platform, typed] of [
      ['instagram', 'https://facebook.com/dinegrid'],
      ['instagram', 'https://instagram.com.evil.test/dinegrid'],
      ['instagram', 'https://evilinstagram.com/dinegrid'],
      ['instagram', 'https://evil.test/instagram.com/x'],
      ['facebook', 'javascript:alert(1)//facebook.com/x'],
      ['facebook', 'https://user:pass@facebook.com/x'],
      ['facebook', 'https://facebook.com:8443/x'],
      ['facebook', 'https://facebook.com/a b'],
      ['facebook', 'https://facebook.com/"onload='],
      ['linkedin', 'https://www.linkedin.com/'],
      ['linkedin', 'linkedin.com'],
      ['linkedin', '@dinegrid'],
      ['linkedin', `https://linkedin.com/${'a'.repeat(300)}`],
    ] as const) {
      expect(parseSocialUrl(platform, typed), typed).toHaveProperty('error');
    }
  });

  it('sets some, removes with an empty value, and needs at least one known platform', () => {
    expect(socialLinksSchema.parse({ instagram: 'instagram.com/dinegrid', facebook: ' ' })).toEqual(
      {
        instagram: 'https://instagram.com/dinegrid',
        facebook: null,
      },
    );
    expect(socialLinksSchema.parse({ linkedin: null })).toEqual({ linkedin: null });
    expect(socialLinksSchema.safeParse({}).success).toBe(false);
    expect(socialLinksSchema.safeParse({ youtube: 'https://youtube.com/x' }).success).toBe(false);
    const bad = socialLinksSchema.safeParse({ facebook: 'https://example.test/x' });
    expect(bad.error?.issues[0]?.path).toEqual(['facebook']);
  });
});
