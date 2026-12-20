import type { Me } from './session';

/** Where signed-in staff land: the console's dashboard (`/` is the public website). */
export const CONSOLE_HOME = '/dashboard';

/** Only same-site paths: `?next=https://evil.example` must not become a redirect. */
export function safeNext(value: string | null): string | null {
  // Browsers read `\` as `/` in URLs, so `/\evil.example` would also leave the site.
  return value && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')
    ? value
    : null;
}

export function homeFor(me: Me, next: string | null): string {
  if (next) return next;
  // Until the email is verified only Account works (D-227).
  if (!me.user.emailVerified) return '/account';
  if (me.activeTenantId) return CONSOLE_HOME;
  if (me.memberships.length > 0) return '/choose-restaurant';
  if (me.user.platformRole === 'super_admin') return '/admin/growth';
  return CONSOLE_HOME;
}
