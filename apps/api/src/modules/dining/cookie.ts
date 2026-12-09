import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { CookieAction } from './service';

/**
 * A guest's place at a table (Task 2.7). Like the staff cookie: HttpOnly (page scripts
 * cannot read it), Secure, SameSite=Lax, and `__Host-` so no subdomain can set or read it.
 * It holds a random secret; the database keeps only its SHA-256.
 */
export const GUEST_COOKIE = '__Host-dg_guest';

const OPTIONS = { httpOnly: true, secure: true, sameSite: 'Lax', path: '/' } as const;

export function readGuestCookie(c: Context): string | undefined {
  return getCookie(c, GUEST_COOKIE);
}

export function applyGuestCookie(c: Context, action: CookieAction, now: number) {
  if (action === null) return;
  if ('clear' in action) {
    deleteCookie(c, GUEST_COOKIE, OPTIONS);
    return;
  }
  setCookie(c, GUEST_COOKIE, action.set, {
    ...OPTIONS,
    maxAge: Math.max(0, Math.floor((action.expiresAt - now) / 1000)),
  });
}
