import { Hono } from 'hono';
import type { AppEnv } from '../../env';

export const SERVICE_NAME = 'dinegrid-api';

/**
 * Liveness check. Reports only that the Worker is running and which environment it is.
 * It deliberately does not touch D1 or other bindings: dependency checks belong in a
 * separate readiness endpoint, added once those bindings exist.
 */
export const healthRoutes = new Hono<AppEnv>().get('/', (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({
    ok: true as const,
    data: {
      status: 'ok' as const,
      service: SERVICE_NAME,
      environment: c.env.APP_ENV,
    },
  });
});
