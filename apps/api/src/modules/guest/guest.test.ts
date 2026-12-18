import { describe, expect, it, vi } from 'vitest';
import { testClient } from '../../../test/helpers/http';
import { GUEST_APP_MARKER, GUEST_APP_PAGE } from './routes';

const PAGE = `<!doctype html>${GUEST_APP_MARKER} /><title>Menu</title><div id="root"></div>`;

function assets(response: () => Response) {
  const fetch = vi.fn(async (_input: RequestInfo | URL) => response());
  return { fetch, binding: { fetch } as unknown as Fetcher };
}

describe('guest app page at /t/<token>', () => {
  it("answers any QR address with the guest app's page, never cached or referred", async () => {
    const { fetch, binding } = assets(
      () => new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
    );
    const guest = testClient({ env: { ASSETS: binding } });
    const res = await guest.get(`/t/${'A'.repeat(32)}`);
    expect(res.status).toBe(200);
    expect(new TextDecoder().decode(res.bytes)).toBe(PAGE);
    expect(res.res.headers.get('content-type')).toContain('text/html');
    expect(res.res.headers.get('cache-control')).toBe('no-cache');
    expect(res.res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.res.headers.get('x-content-type-options')).toBe('nosniff');
    const asked = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(asked.pathname).toBe(GUEST_APP_PAGE);
    // The token is not looked up here (the page asks the API), so any address answers.
    expect((await guest.get('/t/anything')).status).toBe(200);
  });

  it('says plainly when the guest app was not deployed', async () => {
    const { binding } = assets(() => new Response('Not found', { status: 404 }));
    const res = await testClient({ env: { ASSETS: binding } }).get(`/t/${'A'.repeat(32)}`);
    expect(res.status).toBe(503);
    expect(new TextDecoder().decode(res.bytes)).toMatch(/ask a member of staff/);
  });

  it("never shows the console's page in its place (assets fallback without the guest build)", async () => {
    const { binding } = assets(
      () =>
        new Response('<!doctype html><title>DineGrid</title><div id="root"></div>', {
          headers: { 'content-type': 'text/html' },
        }),
    );
    const res = await testClient({ env: { ASSETS: binding } }).get(`/t/${'A'.repeat(32)}`);
    expect(res.status).toBe(503);
    expect(new TextDecoder().decode(res.bytes)).toMatch(/ask a member of staff/);
  });

  it('only answers GET', async () => {
    const { fetch, binding } = assets(() => new Response(PAGE));
    const res = await testClient({ env: { ASSETS: binding } }).request('POST', '/t/abc', {});
    expect(res.status).not.toBe(200);
    expect(fetch).not.toHaveBeenCalled();
  });
});
