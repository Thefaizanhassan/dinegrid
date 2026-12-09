import { env, exports } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';

// Requests go through the Worker's real fetch handler inside workerd.
const request = (path: string, init?: RequestInit) =>
  exports.default.fetch(new Request(`https://api.test${path}`, init));

describe('GET /api/v1/health', () => {
  it('returns 200 with service status and environment', async () => {
    const res = await request('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
    expect(await res.json()).toEqual({
      ok: true,
      data: { status: 'ok', service: 'dinegrid-api', environment: 'local' },
    });
  });

  it('rejects other methods with a JSON 404', async () => {
    const res = await request('/api/v1/health', { method: 'POST' });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
        requestId: res.headers.get('X-Request-Id'),
      },
    });
  });
});

describe('unknown routes', () => {
  it('return a JSON 404 envelope, not HTML or plain text', async () => {
    const res = await request('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});

describe('GET /api/v1/health/ready', () => {
  it('returns 200 when D1 answers', async () => {
    const res = await request('/api/v1/health/ready');

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      ok: true,
      data: { status: 'ready', checks: { database: 'ok' } },
    });
  });

  it('returns 503 and logs the cause when D1 fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const brokenDb = {
      prepare: () => {
        throw new Error('D1 is unreachable');
      },
    } as unknown as D1Database;

    const res = await createApp().request('/api/v1/health/ready', {}, { ...env, DB: brokenDb });

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toMatchObject({
      ok: false,
      error: { code: 'SERVICE_UNAVAILABLE', message: 'Database unavailable' },
    });
    expect(JSON.stringify(body)).not.toContain('unreachable');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      error: { message: 'D1 is unreachable' },
    });
    spy.mockRestore();
  });
});
