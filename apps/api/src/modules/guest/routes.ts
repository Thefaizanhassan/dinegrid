import { Hono } from 'hono';
import type { AppEnv } from '../../env';
import { log } from '../../lib/log';

/** Where the guest app's built page lives in the static assets (apps/guest, `base: '/g/'`). */
export const GUEST_APP_PAGE = '/g/';

/**
 * Every table QR address (`/t/<token>`) answers with the guest app's page (Task 2.6). The
 * page reads the token from the address and asks the public API for the table and menu,
 * so this route reads nothing from the database.
 */
export const guestAppRoutes = new Hono<AppEnv>().get('/*', async (c) => {
  const page = await c.env.ASSETS.fetch(new URL(GUEST_APP_PAGE, c.req.url));
  if (!page.ok) {
    log('error', 'guest_app_missing', { status: page.status });
    return c.text('The menu cannot be shown right now. Please ask a member of staff.', 503);
  }
  const headers = new Headers(page.headers);
  // The page must be fetched fresh after a deployment; its scripts have hashed names.
  headers.set('Cache-Control', 'no-cache');
  // The address holds the table's QR token: never send it to another site.
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(page.body, { status: 200, headers });
});
