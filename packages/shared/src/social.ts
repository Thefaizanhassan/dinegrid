import { z } from 'zod';

/**
 * DineGrid's official social media pages (D-254), set by a Super Admin and shown as icons in
 * the footer of the public website. A platform without a link is not shown.
 */
export const SOCIAL_PLATFORMS = ['instagram', 'facebook', 'linkedin'] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export const SOCIAL_LABELS: Record<SocialPlatform, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
};

/** Where each platform's pages live; any subdomain of these (www, m, in) is accepted. */
const HOSTS: Record<SocialPlatform, readonly string[]> = {
  instagram: ['instagram.com'],
  facebook: ['facebook.com', 'fb.com'],
  linkedin: ['linkedin.com'],
};

export const MAX_SOCIAL_URL = 300;

/** scheme (optional), host, path, query; a trailing #fragment is dropped. */
const ADDRESS =
  /^(?:https?:\/\/)?([a-z0-9.-]+)((?:\/[\p{L}\p{M}\p{N}\-._~%!$&'()*+,;=:@]*)*)(\?[\p{L}\p{M}\p{N}\-._~%!$&'()*+,;=:@/]*)?(?:#\S*)?$/iu;

/**
 * The address to store for what was typed: https, on the platform's own site, naming a page.
 * "instagram.com/dinegrid" and "http://…" are completed to https. Links go on every public
 * page, so nothing else (another site, a port, sign-in details) is accepted.
 */
export function parseSocialUrl(
  platform: SocialPlatform,
  typed: string,
): { url: string } | { error: string } {
  const label = SOCIAL_LABELS[platform];
  const example = `https://www.${HOSTS[platform][0]}/…`;
  const [, rawHost = '', path = '', query = ''] = ADDRESS.exec(typed.trim()) ?? [];
  const host = rawHost.toLowerCase();
  if (!HOSTS[platform].some((h) => host === h || host.endsWith(`.${h}`)) || host.includes('..')) {
    return { error: `Enter a link to ${label}, like ${example}` };
  }
  if (path.replace(/\//g, '') === '') {
    return { error: `Add the page’s name: this is only ${label}’s home page` };
  }
  const url = `https://${host}${path}${query}`;
  if (url.length > MAX_SOCIAL_URL) return { error: `At most ${MAX_SOCIAL_URL} characters` };
  return { url };
}

/** One platform's link: an address to set, or an empty string (or null) to take it off. */
const link = (platform: SocialPlatform) =>
  z
    .string()
    .nullable()
    .transform((typed, ctx) => {
      if (!typed?.trim()) return null;
      const result = parseSocialUrl(platform, typed);
      if ('url' in result) return result.url;
      ctx.addIssue({ code: 'custom', message: result.error });
      return z.NEVER;
    });

/** Platforms given are changed; the others stay as they are. */
export const socialLinksSchema = z
  .strictObject({
    instagram: link('instagram'),
    facebook: link('facebook'),
    linkedin: link('linkedin'),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one link');
export type SocialLinksInput = z.infer<typeof socialLinksSchema>;

export type SocialLinkDto = { platform: SocialPlatform; url: string };
export type AdminSocialLinkDto = SocialLinkDto & {
  updatedAt: number;
  updatedByName: string | null;
};
