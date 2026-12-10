import {
  REALTIME_CLOSE,
  REALTIME_PING,
  REALTIME_PONG,
  type RealtimeEventDto,
  type RealtimeServerMessage,
} from '@dinegrid/shared';
import { DurableObject } from 'cloudflare:workers';

/**
 * Live hubs (Task 3.1, architecture §5). A hub holds WebSocket connections and passes on the
 * events it is given; it stores no business data, so losing one loses nothing: screens fetch
 * from D1 again when they reconnect. Connections use the Hibernation API (the hub can be
 * evicted from memory while sockets stay open) and pings are answered without waking it.
 *
 * Hubs are reached only through the Worker: `routes.ts` checks who is connecting and passes
 * the result in `CONNECTION_HEADER` on a request it builds itself (a client's own headers
 * never reach a hub), and `delivery.ts` calls `publish()`.
 */

export const CONNECTION_HEADER = 'X-DineGrid-Connection';

/** Who a connection belongs to, kept with the socket across hibernation. */
export type HubConnection =
  | { kind: 'staff'; membershipId: string; connectedAt: number; expiresAt: number }
  | { kind: 'guest'; guestSessionId: string; connectedAt: number; expiresAt: number };

/** An event as the delivery sends it: the client's view plus routing details. */
export type HubEvent = RealtimeEventDto & {
  data: Record<string, string | number | null>;
};

const tagOf = (c: HubConnection) =>
  c.kind === 'staff' ? `member:${c.membershipId}` : `guest:${c.guestSessionId}`;

abstract class Hub extends DurableObject<Env> {
  /** Most open connections at once; more are refused (429) to bound a hub's fan-out. */
  protected abstract readonly maxConnections: number;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(REALTIME_PING, REALTIME_PONG),
    );
  }

  override async fetch(request: Request): Promise<Response> {
    const raw = request.headers.get(CONNECTION_HEADER);
    if (request.headers.get('Upgrade') !== 'websocket' || !raw) {
      return new Response('Expected a WebSocket upgrade from the API', { status: 426 });
    }
    const connection = JSON.parse(raw) as HubConnection;
    this.closeExpired(connection.connectedAt);
    if (this.ctx.getWebSockets().length >= this.maxConnections) {
      return new Response('Too many live connections', { status: 429 });
    }
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server, [tagOf(connection)]);
    server.serializeAttachment(connection);
    send(server, { type: 'hello', at: connection.connectedAt });
    return new Response(null, { status: 101, webSocket: client });
  }

  /**
   * Sends one event to every connection that may see it and returns how many were sent.
   * Connections past their age are closed instead, so reconnecting checks access again.
   */
  async publish(event: HubEvent, now: number): Promise<number> {
    const message: RealtimeServerMessage = { type: 'event', event: this.view(event) };
    let sent = 0;
    for (const ws of this.recipients(event)) {
      const connection = ws.deserializeAttachment() as HubConnection;
      if (connection.expiresAt <= now) {
        safeClose(ws, REALTIME_CLOSE.REAUTHENTICATE, 'Reconnect');
      } else if (send(ws, message)) {
        sent++;
      }
    }
    this.afterPublish(event);
    return sent;
  }

  /** Open connections (tests and diagnostics). */
  async connectionCount(): Promise<number> {
    return this.ctx.getWebSockets().length;
  }

  protected abstract view(event: HubEvent): RealtimeEventDto;
  /** The connections an event goes to; all of them unless a hub narrows it. */
  protected recipients(_event: HubEvent): WebSocket[] {
    return this.ctx.getWebSockets();
  }
  protected afterPublish(_event: HubEvent): void {}

  protected closeExpired(now: number) {
    for (const ws of this.ctx.getWebSockets()) {
      const connection = ws.deserializeAttachment() as HubConnection;
      if (connection.expiresAt <= now) safeClose(ws, REALTIME_CLOSE.REAUTHENTICATE, 'Reconnect');
    }
  }

  override async webSocketMessage(): Promise<void> {
    // Clients only ping, which the auto-response answers; anything else is ignored.
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    safeClose(ws, code, reason);
  }
}

/**
 * The key in an event's data that limits it to one member's screens (Task 3.4): a guest's
 * call reaches the table's waiter only. Absent or null: every staff screen of the outlet.
 * Never sent to screens.
 */
export const AUDIENCE_KEY = 'audience';

/** One per outlet (named by its branch id): the outlet's staff screens. */
export class BranchHub extends Hub {
  protected readonly maxConnections = 200;

  protected view(event: HubEvent): RealtimeEventDto {
    const { id, type, entity, at } = event;
    const data = Object.fromEntries(
      Object.entries(event.data).filter(([key]) => key !== AUDIENCE_KEY),
    );
    return { id, type, entity, at, data };
  }

  protected override recipients(event: HubEvent): WebSocket[] {
    const audience = event.data[AUDIENCE_KEY];
    return typeof audience === 'string'
      ? this.ctx.getWebSockets(`member:${audience}`)
      : this.ctx.getWebSockets();
  }
}

/** One per table sitting (named by its dining session id): the guests' phones. */
export class DiningSessionHub extends Hub {
  protected readonly maxConnections = 60;

  /** Guests never see staff details: no `data`. */
  protected view(event: HubEvent): RealtimeEventDto {
    const { id, type, entity, at } = event;
    return { id, type, entity, at };
  }

  protected override afterPublish(event: HubEvent): void {
    if (event.type === 'dining.closed') {
      for (const ws of this.ctx.getWebSockets()) {
        safeClose(ws, REALTIME_CLOSE.CLOSED, 'Table closed');
      }
    } else if (event.type === 'dining.guest_left') {
      const guest = event.data.guestSessionId;
      if (typeof guest === 'string') {
        for (const ws of this.ctx.getWebSockets(`guest:${guest}`)) {
          safeClose(ws, REALTIME_CLOSE.LEFT, 'Left the table');
        }
      }
    }
  }
}

function send(ws: WebSocket, message: RealtimeServerMessage): boolean {
  try {
    ws.send(JSON.stringify(message));
    return true;
  } catch {
    return false; // already closing
  }
}

function safeClose(ws: WebSocket, code: number, reason: string) {
  try {
    ws.close(code, reason);
  } catch {
    // already closed
  }
}
