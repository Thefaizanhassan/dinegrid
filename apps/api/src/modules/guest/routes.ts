import { Hono } from 'hono';
import type { AppEnv } from '../../env';
import { log } from '../../lib/log';

/** Where the guest app's built page lives in the static assets (apps/guest, `base: '/g/'`). */
export const GUEST_APP_PAGE = '/g/';

/**
 * In the guest app's index.html. Without the guest build, the assets' single-page fallback
 * answers /g/ with the console's page (status 200), which would show a guest "page not
 * found": the marker tells the two apart.
 */
export const GUEST_APP_MARKER = '<meta name="dinegrid-app" content="guest"';

/**
 * Every table QR address (`/t/<token>`) answers with the guest app's page (Task 2.6). The
 * page reads the token from the address and asks the public API for the table and menu,
 * so this route reads nothing from the database.
 */
export const guestAppRoutes = new Hono<AppEnv>().get('/*', async (c) => {
  const page = await c.env.ASSETS.fetch(new URL(GUEST_APP_PAGE, c.req.url));
  const html = page.ok ? await page.text() : '';
  if (!html.includes(GUEST_APP_MARKER)) {
    log('error', 'guest_app_missing', { status: page.status, otherPage: page.ok });
    return c.text('The menu cannot be shown right now. Please ask a member of staff.', 503);
  }
  const headers = new Headers(page.headers);
  // The page must be fetched fresh after a deployment; its scripts have hashed names.
  headers.set('Cache-Control', 'no-cache');
  // The address holds the table's QR token: never send it to another site.
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.delete('Content-Length');
  return new Response(html, { status: 200, headers });
});
