import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { errorHandler } from '../middleware/error-handler';
import { requestIdMiddleware } from '../middleware/request-id';
import { ok } from './response';
import { readJson } from './validation';

const schema = z.object({
  name: z.string().min(1),
  items: z.array(z.object({ qty: z.number().int() })),
});

function app() {
  const a = new Hono<AppEnv>();
  a.use('*', requestIdMiddleware);
  a.post('/', async (c) => ok(c, await readJson(c, schema, 200)));
  a.onError(errorHandler);
  return a;
}

const send = (body: string, contentType = 'application/json') =>
  app().request('/', { method: 'POST', headers: { 'content-type': contentType }, body }, env);

describe('readJson', () => {
  it('returns parsed, validated data', async () => {
    const res = await send(JSON.stringify({ name: 'x', items: [{ qty: 1 }] }));
    expect(await res.json()).toEqual({ ok: true, data: { name: 'x', items: [{ qty: 1 }] } });
  });

  it('reports nested field paths', async () => {
    const res = await send(JSON.stringify({ name: '', items: [{ qty: 1.5 }] }));
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { details: { fields: { path: string }[] } } };
    expect(body.error.details.fields.map((f) => f.path)).toEqual(['name', 'items.0.qty']);
  });

  it('uses (root) for a non-object body', async () => {
    const res = await send('[]');
    const body = (await res.json()) as { error: { details: { fields: { path: string }[] } } };
    expect(body.error.details.fields[0]?.path).toBe('(root)');
  });

  it('requires a JSON content type', async () => {
    expect((await send('{}', 'text/plain')).status).toBe(400);
  });

  it('rejects bodies over the limit', async () => {
    const res = await send(JSON.stringify({ name: 'x'.repeat(300), items: [] }));
    expect(res.status).toBe(413);
  });
});
