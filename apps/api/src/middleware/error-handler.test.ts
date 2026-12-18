import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../env';
import { errors } from '../lib/errors';
import { isUuidV7 } from '../lib/id';
import { created, ok } from '../lib/response';
import { errorHandler, notFoundHandler } from './error-handler';
import { requestIdMiddleware } from './request-id';

/** A test-only app wired exactly like the real one, with routes that fail in each way. */
function testApp() {
  const app = new Hono<AppEnv>();
  app.use('*', requestIdMiddleware);
  app.get('/ok', (c) => ok(c, { value: 1 }, { meta: { nextCursor: 'abc' } }));
  app.post('/created', (c) => created(c, { id: 'x' }));
  app.get('/validation', () => {
    throw errors.validation([{ path: 'email', message: 'Invalid email' }]);
  });
  app.get('/not-found', () => {
    throw errors.notFound('Branch');
  });
  app.get('/rate-limited', () => {
    throw errors.rateLimited(30);
  });
  app.get('/http-400', () => {
    throw new HTTPException(400, { message: 'Malformed JSON in request body' });
  });
  app.get('/http-502', () => {
    throw new HTTPException(502, { message: 'upstream secret detail' });
  });
  app.get('/crash', () => {
    throw new Error('SQLITE_CONSTRAINT: UNIQUE constraint failed: users.email');
  });
  app.get('/throw-string', () => {
    throw 'something odd';
  });
  app.notFound(notFoundHandler);
  app.onError(errorHandler);
  return app;
}

async function call(path: string, method = 'GET') {
  const res = await testApp().request(path, { method });
  return { res, body: (await res.json()) as Record<string, unknown> };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('request id', () => {
  it('is a server-generated UUIDv7 on every response, matching the error body', async () => {
    const { res, body } = await call('/not-found');
    const header = res.headers.get('X-Request-Id');
    expect(isUuidV7(header)).toBe(true);
    expect(body).toMatchObject({ error: { requestId: header } });
  });

  it('ignores a client-supplied X-Request-Id', async () => {
    const res = await testApp().request('/ok', { headers: { 'X-Request-Id': 'client-chosen' } });
    expect(res.headers.get('X-Request-Id')).not.toBe('client-chosen');
    expect(isUuidV7(res.headers.get('X-Request-Id'))).toBe(true);
  });

  it('differs between requests', async () => {
    const a = (await call('/ok')).res.headers.get('X-Request-Id');
    const b = (await call('/ok')).res.headers.get('X-Request-Id');
    expect(a).not.toBe(b);
  });
});

describe('success envelope', () => {
  it('wraps data and meta', async () => {
    const { res, body } = await call('/ok');
    expect(res.status).toBe(200);
    expect(body).toEqual({ ok: true, data: { value: 1 }, meta: { nextCursor: 'abc' } });
  });

  it('created() responds 201', async () => {
    const { res, body } = await call('/created', 'POST');
    expect(res.status).toBe(201);
    expect(body).toEqual({ ok: true, data: { id: 'x' } });
  });
});

describe('error envelope', () => {
  it('sends AppError code, message and details', async () => {
    const { res, body } = await call('/validation');
    expect(res.status).toBe(422);
    expect(body).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed',
        details: { fields: [{ path: 'email', message: 'Invalid email' }] },
      },
    });
  });

  it('applies AppError headers', async () => {
    const { res, body } = await call('/rate-limited');
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('30');
    expect(body).toMatchObject({ error: { code: 'RATE_LIMITED' } });
  });

  it('maps Hono 4xx exceptions', async () => {
    const { res, body } = await call('/http-400');
    expect(res.status).toBe(400);
    expect(body).toMatchObject({
      error: { code: 'BAD_REQUEST', message: 'Malformed JSON in request body' },
    });
  });

  it('hides the message of Hono 5xx exceptions', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { res, body } = await call('/http-502');
    expect(res.status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('upstream secret detail');
  });

  it('turns unexpected errors into a generic 500 and logs the real cause', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { res, body } = await call('/crash');

    expect(res.status).toBe(500);
    expect(body).toEqual({
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
        requestId: res.headers.get('X-Request-Id'),
      },
    });
    expect(JSON.stringify(body)).not.toMatch(/SQLITE|users\.email|stack/i);

    expect(spy).toHaveBeenCalledTimes(1);
    const entry = spy.mock.calls[0]![0] as Record<string, unknown>;
    expect(entry).toMatchObject({
      level: 'error',
      requestId: res.headers.get('X-Request-Id'),
      method: 'GET',
      path: '/crash',
      code: 'INTERNAL_ERROR',
      error: { message: 'SQLITE_CONSTRAINT: UNIQUE constraint failed: users.email' },
    });
  });

  it('handles non-Error throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { res, body } = await call('/throw-string');
    expect(res.status).toBe(500);
    expect(body).toMatchObject({ error: { code: 'INTERNAL_ERROR' } });
  });

  it('does not log expected 4xx errors', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await call('/validation');
    await call('/not-found');
    expect(spy).not.toHaveBeenCalled();
  });

  it('answers unknown routes with NOT_FOUND', async () => {
    const { res, body } = await call('/nowhere');
    expect(res.status).toBe(404);
    expect(body).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'Route not found' },
    });
  });
});
