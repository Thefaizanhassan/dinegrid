/**
 * Live updates (Task 3.1). Business writes store an event in the same D1 batch (the
 * transactional outbox); the Worker then pushes it to the outlet's staff screens and to the
 * phones at the table over WebSockets. Events say *what changed*, never the new data:
 * screens fetch the data again through the normal API, which checks permissions. Events
 * can arrive twice or out of order, and a screen that reconnects fetches everything again.
 *
 * Zod-free: the guest app imports this.
 */

export const REALTIME_EVENT_TYPES = [
  'order.placed',
  'order.confirmed',
  'order.rejected',
  /** A platform order was called off (D-215). */
  'order.cancelled',
  /** Something else about an order changed, e.g. a platform order's payment (D-215). */
  'order.updated',
  /** Items of the order moved in the kitchen (Task 3.3). */
  'order.kitchen_updated',
  'dining.guest_joined',
  'dining.guest_left',
  'dining.guest_updated',
  'dining.closed',
  'assignment.changed',
  /** A guest called a waiter or asked for the bill; only the table's waiter hears it (Task 3.4). */
  'assistance.requested',
  /** A request was answered, done or taken back (same audience). */
  'assistance.updated',
  /** Something every floor screen shows changed at a table: a call or bill request opened or closed. */
  'table.updated',
] as const;
export type RealtimeEventType = (typeof REALTIME_EVENT_TYPES)[number];

export const REALTIME_ENTITY_TYPES = [
  'order',
  'dining_session',
  'guest_session',
  'table',
  'assistance_request',
] as const;
export type RealtimeEntityType = (typeof REALTIME_ENTITY_TYPES)[number];

/** What a screen receives about one change. */
export type RealtimeEventDto = {
  id: string;
  type: RealtimeEventType;
  entity: { type: RealtimeEntityType; id: string };
  /** When the change was stored (ms since epoch). */
  at: number;
  /**
   * Staff screens only: a few words for a notice, e.g. `{ number: 12, tableCode: 'T4' }`
   * for an order. Never sent to guests.
   */
  data?: Record<string, string | number | null>;
};

/** Messages from the server on a live connection. */
export type RealtimeServerMessage =
  /** Sent on connect: fetch everything once (anything may have changed while away). */
  { type: 'hello'; at: number } | { type: 'event'; event: RealtimeEventDto };

/** The text a client sends to keep the connection open; the server answers `pong`. */
export const REALTIME_PING = 'ping';
export const REALTIME_PONG = 'pong';
/** How often clients ping (some networks drop connections that stay silent ~60 s). */
export const REALTIME_PING_INTERVAL_MS = 25_000;

/**
 * Close codes the server uses. Clients reconnect after any close except `LEFT` and
 * `CLOSED` (the guest is no longer at the table).
 */
export const REALTIME_CLOSE = {
  /** The connection is old; reconnecting checks the sign-in or the guest's place again. */
  REAUTHENTICATE: 4001,
  /** The guest left the table or moved to another one. */
  LEFT: 4003,
  /** Staff closed the table. */
  CLOSED: 4004,
} as const;

/** Event types each kind of screen reacts to. */
export const ORDER_EVENTS: readonly RealtimeEventType[] = [
  'order.placed',
  'order.confirmed',
  'order.rejected',
  'order.cancelled',
  'order.updated',
  'order.kitchen_updated',
];
export const ASSISTANCE_EVENTS: readonly RealtimeEventType[] = [
  'assistance.requested',
  'assistance.updated',
];
export const DINING_EVENTS: readonly RealtimeEventType[] = [
  'dining.guest_joined',
  'dining.guest_left',
  'dining.guest_updated',
  'dining.closed',
];

/** How long to wait before reconnect attempt `attempt` (0, 1, 2…): 1 s doubling to 30 s, with jitter. */
export function realtimeReconnectDelay(
  attempt: number,
  random: () => number = Math.random,
): number {
  const base = Math.min(30_000, 1000 * 2 ** Math.max(0, Math.min(attempt, 15)));
  // Between half and the whole delay, so phones that lost the network together do not
  // all come back in the same second.
  return Math.round(base * (0.5 + random() / 2));
}

/** `wss://host/api/v1/realtime/…` for the page's own origin (`ws://` on plain http). */
export function realtimeSocketUrl(
  location: { protocol: string; host: string },
  path: string,
): string {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/v1/realtime${path}`;
}

/** A server message, or null for anything this client does not understand. */
export function parseRealtimeMessage(text: unknown): RealtimeServerMessage | null {
  if (typeof text !== 'string' || text === REALTIME_PONG) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const message = value as { type?: unknown; at?: unknown; event?: unknown };
  if (message.type === 'hello' && typeof message.at === 'number') {
    return { type: 'hello', at: message.at };
  }
  if (message.type === 'event' && typeof message.event === 'object' && message.event !== null) {
    const event = message.event as Partial<RealtimeEventDto>;
    if (
      typeof event.id === 'string' &&
      typeof event.type === 'string' &&
      (REALTIME_EVENT_TYPES as readonly string[]).includes(event.type) &&
      typeof event.at === 'number' &&
      typeof event.entity === 'object' &&
      event.entity !== null
    ) {
      return { type: 'event', event: event as RealtimeEventDto };
    }
  }
  return null;
}

/** Just what the client needs of a browser `WebSocket` (so this file needs no DOM types). */
export interface RealtimeSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/** What the client wants to hear from a socket it opened. */
export type RealtimeSocketHandlers = {
  open: () => void;
  message: (data: unknown) => void;
  close: (code: number) => void;
};

export type RealtimeStatus = 'connecting' | 'live' | 'reconnecting' | 'stopped';

export type RealtimeClientOptions = {
  url: string;
  /** Opens a browser `WebSocket` and forwards its events to `on`; a fake in tests. */
  open: (url: string, on: RealtimeSocketHandlers) => RealtimeSocket;
  timers: {
    set: (run: () => void, ms: number) => unknown;
    clear: (id: unknown) => void;
  };
  onMessage: (message: RealtimeServerMessage) => void;
  onStatus?: (status: RealtimeStatus) => void;
  /** After a close, whether to connect again (default: always). */
  shouldReconnect?: (code: number) => boolean;
  random?: () => number;
};

const SOCKET_OPEN = 1;

/**
 * Keeps one live connection open: pings so idle networks do not drop it, and reconnects
 * with growing delays after it closes, until `stop()` or `shouldReconnect` says no.
 * The status turns `live` on the server's `hello`, which also tells the screen to fetch
 * everything again (it may have missed events while away).
 */
export function createRealtimeClient(options: RealtimeClientOptions): { stop: () => void } {
  const { timers } = options;
  let socket: RealtimeSocket | null = null;
  let ping: unknown = null;
  let retry: unknown = null;
  let attempt = 0;
  let stopped = false;

  const status = (s: RealtimeStatus) => options.onStatus?.(s);
  const clearPing = () => {
    if (ping !== null) timers.clear(ping);
    ping = null;
  };
  const schedulePing = () => {
    clearPing();
    ping = timers.set(() => {
      if (socket?.readyState === SOCKET_OPEN) socket.send(REALTIME_PING);
      schedulePing();
    }, REALTIME_PING_INTERVAL_MS);
  };

  const connect = () => {
    retry = null;
    // Events from a socket this client has let go of (after stop or a newer connect) are
    // ignored: `socket` no longer points at it.
    let current: RealtimeSocket | null = null;
    const on: RealtimeSocketHandlers = {
      open: () => {
        if (current !== null && socket === current) schedulePing();
      },
      message: (data) => {
        if (current === null || socket !== current) return;
        const message = parseRealtimeMessage(data);
        if (!message) return;
        if (message.type === 'hello') {
          attempt = 0;
          status('live');
        }
        options.onMessage(message);
      },
      close: (code) => {
        if (current === null || socket !== current) return;
        socket = null;
        clearPing();
        if (stopped) return;
        if (options.shouldReconnect && !options.shouldReconnect(code)) {
          stopped = true;
          status('stopped');
          return;
        }
        reconnect();
      },
    };
    try {
      current = options.open(options.url, on);
    } catch {
      reconnect();
      return;
    }
    socket = current;
  };

  const reconnect = () => {
    status('reconnecting');
    retry = timers.set(connect, realtimeReconnectDelay(attempt++, options.random));
  };

  status('connecting');
  connect();

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      clearPing();
      if (retry !== null) timers.clear(retry);
      const s = socket;
      socket = null;
      s?.close(1000, 'done');
      status('stopped');
    },
  };
}
