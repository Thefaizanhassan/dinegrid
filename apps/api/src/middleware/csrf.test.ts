import { describe, expect, it } from 'vitest';
import { testClient } from '../../test/helpers/http';

// Uses the real app: /api/v1/auth/logout is a state-changing endpoint that needs no body.
describe('CSRF guard', () => {
  const post = (headers: Record<string, string>) =>
    testClient().post('/api/v1/auth/logout', undefined, headers);

  it('allows same-origin requests', async () => {
    expect((await post({ origin: 'http://dinegrid.test' })).status).toBe(200);
  });

  it('allows origins listed in ALLOWED_ORIGINS (the Vite dev server)', async () => {
    expect((await post({ origin: 'http://localhost:5173' })).status).toBe(200);
  });

  it('allows requests without Origin (non-browser clients)', async () => {
    expect((await post({})).status).toBe(200);
  });

  it('blocks a foreign Origin', async () => {
    const res = await post({ origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(res.body?.error).toMatchObject({
      code: 'FORBIDDEN',
      message: 'Cross-site request blocked',
    });
  });

  it('blocks cross-site requests that hide their Origin', async () => {
    expect((await post({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
  });

  it('does not affect safe methods', async () => {
    const res = await testClient().get('/api/v1/health', { origin: 'https://evil.example' });
    expect(res.status).toBe(200);
  });
});
