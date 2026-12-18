import { Hono } from 'hono';
import type { AppEnv } from '../../env';
import { errors } from '../../lib/errors';
import { ok } from '../../lib/response';

export const SERVICE_NAME = 'dinegrid-api';

export const healthRoutes = new Hono<AppEnv>()
  /**
   * Liveness: the Worker is running. Touches no bindings, so it stays cheap and is not
   * affected by a dependency outage.
   */
  .get('/', (c) => {
    c.header('Cache-Control', 'no-store');
    return ok(c, { status: 'ok' as const, service: SERVICE_NAME, environment: c.env.APP_ENV });
  })
  /**
   * Readiness: the Worker can reach D1. Answers 503 SERVICE_UNAVAILABLE (and logs the cause)
   * when the database cannot be queried. Uses a constant query that reads no table.
   */
  .get('/ready', async (c) => {
    c.header('Cache-Control', 'no-store');
    try {
      await c.env.DB.prepare('SELECT 1').first();
    } catch (cause) {
      throw errors.serviceUnavailable('Database unavailable', cause);
    }
    return ok(c, { status: 'ready' as const, checks: { database: 'ok' as const } });
  });
