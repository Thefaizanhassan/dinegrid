import { Hono } from 'hono';
import type { AppEnv } from './env';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { requestIdMiddleware } from './middleware/request-id';
import { healthRoutes } from './modules/health/routes';

/**
 * Builds the HTTP application: global middleware, then route modules under /api/v1,
 * then the shared 404 and error handlers (all responses use the API envelope).
 */
export function createApp() {
  const app = new Hono<AppEnv>();

  app.use('*', requestIdMiddleware);

  app.route('/api/v1/health', healthRoutes);

  app.notFound(notFoundHandler);
  app.onError(errorHandler);

  return app;
}
