import { describe, expect, it } from 'vitest';
import {
  createRealtimeClient,
  parseRealtimeMessage,
  REALTIME_CLOSE,
  REALTIME_PING,
  REALTIME_PING_INTERVAL_MS,
  realtimeReconnectDelay,
  realtimeSocketUrl,
  type RealtimeServerMessage,
  type RealtimeSocket,
  type RealtimeSocketHandlers,
  type RealtimeStatus,
} from './realtime';

class FakeSocket implements RealtimeSocket {
  readyState = 0;
  sent: string[] = [];
  closedWith: number | null = null;
  constructor(
    readonly url: string,
    readonly on: RealtimeSocketHandlers,
  ) {}
  send(data: string) {
    this.sent.push(data);
  }
  close(code = 1000) {
    this.closedWith = code;
  }
  // Test controls: what the server would do.
  accept() {
    this.readyState = 1;
    this.on.open();
    this.on.message(JSON.stringify({ type: 'hello', at: 1 }));
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.on.close(code);
  }
}

/** Timers run only when the test says so. */
function fakeTimers() {
  let now = 0;
  let next = 1;
  const pending = new Map<number, { at: number; run: () => void }>();
  return {
    timers: {
      set: (run: () => void, ms: number) => {
        const id = next++;
        pending.set(id, { at: now + ms, run });
        return id;
      },
      clear: (id: unknown) => void pending.delete(id as number),
    },
    advance(ms: number) {
      const until = now + ms;
      for (;;) {
        const due = [...pending.entries()]
          .filter(([, t]) => t.at <= until)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]);
        now = due[1].at;
        due[1].run();
      }
      now = until;
    },
    get pendingCount() {
      return pending.size;
    },
  };
}

function setup(shouldReconnect?: (code: number) => boolean) {
  const sockets: FakeSocket[] = [];
  const messages: RealtimeServerMessage[] = [];
  const statuses: RealtimeStatus[] = [];
  const clock = fakeTimers();
  const client = createRealtimeClient({
    url: 'wss://example.test/api/v1/realtime/guest',
    open: (url, on) => {
      const s = new FakeSocket(url, on);
      sockets.push(s);
      return s;
    },
    timers: clock.timers,
    onMessage: (m) => messages.push(m),
    onStatus: (s) => statuses.push(s),
    random: () => 1,
    ...(shouldReconnect ? { shouldReconnect } : {}),
  });
  return { client, sockets, messages, statuses, clock };
}

describe('realtime client helpers', () => {
  it('waits 1 s doubling to 30 s, with jitter between half and all of it', () => {
    expect(realtimeReconnectDelay(0, () => 1)).toBe(1000);
    expect(realtimeReconnectDelay(1, () => 1)).toBe(2000);
    expect(realtimeReconnectDelay(4, () => 1)).toBe(16_000);
    expect(realtimeReconnectDelay(5, () => 1)).toBe(30_000);
    expect(realtimeReconnectDelay(500, () => 1)).toBe(30_000);
    expect(realtimeReconnectDelay(0, () => 0)).toBe(500);
  });

  it('builds the socket address from the page origin', () => {
    expect(realtimeSocketUrl({ protocol: 'https:', host: 'app.example.in' }, '/guest')).toBe(
      'wss://app.example.in/api/v1/realtime/guest',
    );
    expect(realtimeSocketUrl({ protocol: 'http:', host: 'localhost:5173' }, '/branches/b1')).toBe(
      'ws://localhost:5173/api/v1/realtime/branches/b1',
    );
  });

  it('reads hello and event messages and ignores anything else', () => {
    expect(parseRealtimeMessage('{"type":"hello","at":5}')).toEqual({ type: 'hello', at: 5 });
    const event = {
      id: 'e1',
      type: 'order.placed',
      entity: { type: 'order', id: 'o1' },
      at: 5,
      data: { number: 3 },
    };
    expect(parseRealtimeMessage(JSON.stringify({ type: 'event', event }))).toEqual({
      type: 'event',
      event,
    });
    for (const junk of [
      'pong',
      'not json',
      'null',
      '42',
      '{"type":"hello"}',
      '{"type":"event","event":{"id":"e1","type":"order.eaten","entity":{},"at":1}}',
      '{"type":"event"}',
      new ArrayBuffer(2),
    ]) {
      expect(parseRealtimeMessage(junk)).toBeNull();
    }
  });
});

describe('createRealtimeClient', () => {
  it('goes live on hello, passes messages on and pings while open', () => {
    const { sockets, messages, statuses, clock } = setup();
    expect(statuses).toEqual(['connecting']);
    expect(sockets[0]?.url).toBe('wss://example.test/api/v1/realtime/guest');
    sockets[0]?.accept();
    expect(statuses).toEqual(['connecting', 'live']);
    expect(messages).toEqual([{ type: 'hello', at: 1 }]);

    clock.advance(REALTIME_PING_INTERVAL_MS);
    clock.advance(REALTIME_PING_INTERVAL_MS);
    expect(sockets[0]?.sent).toEqual([REALTIME_PING, REALTIME_PING]);
    sockets[0]?.on.message('pong');
    expect(messages).toHaveLength(1);
  });

  it('reconnects with growing delays, and starts again from 1 s once live', () => {
    const { sockets, statuses, clock } = setup();
    sockets[0]?.drop();
    expect(statuses.at(-1)).toBe('reconnecting');
    clock.advance(999);
    expect(sockets).toHaveLength(1);
    clock.advance(1);
    expect(sockets).toHaveLength(2);
    sockets[1]?.drop();
    clock.advance(1999);
    expect(sockets).toHaveLength(2);
    clock.advance(1);
    expect(sockets).toHaveLength(3);

    sockets[2]?.accept();
    expect(statuses.at(-1)).toBe('live');
    sockets[2]?.drop();
    clock.advance(1000);
    expect(sockets).toHaveLength(4);
  });

  it('stops for good when told not to reconnect after a close', () => {
    const { sockets, statuses, clock } = setup(
      (code) => code !== REALTIME_CLOSE.LEFT && code !== REALTIME_CLOSE.CLOSED,
    );
    sockets[0]?.accept();
    sockets[0]?.drop(REALTIME_CLOSE.REAUTHENTICATE);
    clock.advance(1000);
    expect(sockets).toHaveLength(2);
    sockets[1]?.accept();
    sockets[1]?.drop(REALTIME_CLOSE.LEFT);
    expect(statuses.at(-1)).toBe('stopped');
    clock.advance(60_000);
    expect(sockets).toHaveLength(2);
    expect(clock.pendingCount).toBe(0);
  });

  it('stop() closes the socket, cancels timers and ignores late messages', () => {
    const { client, sockets, messages, statuses, clock } = setup();
    sockets[0]?.accept();
    const socket = sockets[0];
    client.stop();
    expect(socket?.closedWith).toBe(1000);
    expect(statuses.at(-1)).toBe('stopped');
    expect(clock.pendingCount).toBe(0);
    socket?.on.message(JSON.stringify({ type: 'hello', at: 2 }));
    socket?.drop();
    clock.advance(60_000);
    expect(sockets).toHaveLength(1);
    expect(messages).toHaveLength(1);
  });

  it('stop() during a wait to reconnect cancels the reconnect', () => {
    const { client, sockets, clock } = setup();
    sockets[0]?.drop();
    client.stop();
    clock.advance(60_000);
    expect(sockets).toHaveLength(1);
  });
});
