import type { RealtimeEventType, RealtimeServerMessage } from '@dinegrid/shared';
import { expect } from 'vitest';
import type { TestClient } from './http';

/** Live (WebSocket) connections in tests (Tasks 3.1, 3.4). */

export type Live = {
  ws: WebSocket;
  messages: RealtimeServerMessage[];
  closed: { code: number; reason: string } | null;
};

/** Opens a live connection with `client`'s cookie and collects what arrives. */
export async function connect(
  client: TestClient,
  path: string,
  headers: Record<string, string> = {},
) {
  const res = await client.request('GET', path, undefined, { upgrade: 'websocket', ...headers });
  if (res.status !== 101) return { status: res.status, body: res.body, live: null };
  const ws = res.res.webSocket;
  if (!ws) throw new Error('no socket');
  const live: Live = { ws, messages: [], closed: null };
  ws.addEventListener('message', (e) => {
    if (typeof e.data === 'string' && e.data !== 'pong') {
      live.messages.push(JSON.parse(e.data) as RealtimeServerMessage);
    }
  });
  ws.addEventListener('close', (e) => {
    live.closed = { code: e.code, reason: e.reason };
  });
  ws.accept();
  return { status: res.status, body: res.body, live };
}

export async function open(client: TestClient, path: string) {
  const c = await connect(client, path);
  expect(c.status).toBe(101);
  if (!c.live) throw new Error('not connected');
  await until(() => c.live?.messages.some((m) => m.type === 'hello') ?? false);
  return c.live;
}

export async function until(check: () => boolean, what = 'condition') {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${what}`);
}

export const events = (live: Live) =>
  live.messages.flatMap((m) => (m.type === 'event' ? [m.event] : []));
export const types = (live: Live) => events(live).map((e) => e.type);

export async function received(live: Live, type: RealtimeEventType) {
  await until(() => types(live).includes(type), type);
  return events(live).find((e) => e.type === type);
}

/** Lets in-flight messages arrive, so a "nothing arrived" check means something. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
