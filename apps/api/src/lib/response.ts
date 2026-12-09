import type { ApiFailure, ApiMeta, ApiSuccess } from '@dinegrid/shared';
import type { Context } from 'hono';
import type { AppError } from './errors';

type SuccessStatus = 200 | 201 | 202;

/** Sends `{ ok: true, data, meta? }`. Every successful JSON API response goes through here. */
export function ok<T>(
  c: Context,
  data: T,
  options: { status?: SuccessStatus; meta?: ApiMeta } = {},
) {
  const body: ApiSuccess<T> = { ok: true, data };
  if (options.meta) body.meta = options.meta;
  return c.json(body, options.status ?? 200);
}

/** Sends `201 Created` with the new resource. */
export function created<T>(c: Context, data: T) {
  return ok(c, data, { status: 201 });
}

/** Sends `{ ok: false, error }` for an AppError. Used by the error and not-found handlers. */
export function fail(c: Context, error: AppError, requestId: string | undefined) {
  const body: ApiFailure = { ok: false, error: { code: error.code, message: error.message } };
  if (error.details) body.error.details = error.details;
  if (requestId) body.error.requestId = requestId;
  for (const [name, value] of Object.entries(error.headers)) c.header(name, value);
  return c.json(body, error.status);
}
