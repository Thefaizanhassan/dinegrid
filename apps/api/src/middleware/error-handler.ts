import type { Context, ErrorHandler, NotFoundHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../env';
import { AppError, errors } from '../lib/errors';
import { log } from '../lib/log';
import { fail } from '../lib/response';

/**
 * Converts exceptions raised by Hono itself (e.g. from built-in middleware) into AppErrors.
 * Their messages are framework-generated, so only known 4xx statuses keep a client message.
 */
function fromHttpException(err: HTTPException): AppError {
  switch (err.status) {
    case 400:
      return errors.badRequest(err.message || undefined);
    case 401:
      return errors.unauthenticated();
    case 403:
      return errors.forbidden();
    case 404:
      return errors.notFound();
    case 413:
      return errors.payloadTooLarge();
    case 429:
      return errors.rateLimited();
    default:
      return err.status >= 500
        ? new AppError('INTERNAL_ERROR', 'Internal server error', { cause: err })
        : errors.badRequest();
  }
}

function requestFields(c: Context<AppEnv>) {
  return {
    requestId: c.get('requestId'),
    method: c.req.method,
    path: c.req.path,
    cfRay: c.req.header('cf-ray'),
  };
}

/**
 * The single place where failures become HTTP responses.
 * - AppError: sent as-is (it was written for the client).
 * - Anything else: logged with its stack, answered with a generic 500 that reveals nothing.
 */
export const errorHandler: ErrorHandler<AppEnv> = (err, c) => {
  let appError: AppError;
  if (err instanceof AppError) {
    appError = err;
  } else if (err instanceof HTTPException) {
    appError = fromHttpException(err);
  } else {
    appError = new AppError('INTERNAL_ERROR', 'Internal server error', { cause: err });
  }

  if (appError.status >= 500) {
    log('error', 'Request failed', {
      ...requestFields(c),
      code: appError.code,
      error: appError.cause ?? appError,
    });
  }

  return fail(c, appError, c.get('requestId'));
};

export const notFoundHandler: NotFoundHandler<AppEnv> = (c) =>
  fail(c, new AppError('NOT_FOUND', 'Route not found'), c.get('requestId'));
