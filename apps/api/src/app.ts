import { Hono } from 'hono';
import type { AppEnv } from './env';
import { healthRoutes } from './modules/health/routes';

/**
 * Builds the HTTP application. Route modules are mounted under /api/v1.
 *
 * The 404 and error handlers keep every API response JSON in the
 * `{ ok: false, error: { code, message } }` shape. Task 1.2 replaces these
 * with typed application errors and request ids.
 */
export function createApp() {
  const app = new Hono<AppEnv>();

  app.route('/api/v1/health', healthRoutes);

  app.notFound((c) =>
    c.json({ ok: false as const, error: { code: 'NOT_FOUND', message: 'Route not found' } }, 404),
  );

  app.onError((err, c) => {
    console.error('Unhandled error', err);
    return c.json(
      { ok: false as const, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      500,
    );
  });

  return app;
}
