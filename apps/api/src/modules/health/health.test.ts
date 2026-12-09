import { exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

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
