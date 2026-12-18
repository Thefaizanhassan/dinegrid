import {
  createRealtimeClient,
  REALTIME_CLOSE,
  realtimeSocketUrl,
  type RealtimeEventType,
  type RealtimeStatus,
} from '@dinegrid/shared';
import { useEffect, useRef, useState } from 'react';

/** Events that arrive close together cause one refresh. */
const COALESCE_MS = 250;

export type LiveChange = { table: boolean; orders: boolean; help: boolean };

const NOTHING: LiveChange = { table: false, orders: false, help: false };
const EVERYTHING: LiveChange = { table: true, orders: true, help: true };

/** Which part of the page an event concerns. */
export function changeFor(type: RealtimeEventType): LiveChange {
  if (type.startsWith('order.')) return { ...NOTHING, orders: true };
  if (type.startsWith('assistance.')) return { ...NOTHING, help: true };
  // A closed table also ends its requests.
  return { ...NOTHING, table: true, help: type === 'dining.closed' };
}

/**
 * Live updates for the table this phone has joined (Task 3.1). The server knows the table
 * from the guest's cookie and sends only "something changed" (never anyone's details); the
 * page then reads its own data again. `onChange` says which part to read again: both on
 * connect (anything may have changed while the phone was away), the table once the server
 * ends the connection because the guest left or staff closed the table.
 */
export function useTableLive(
  enabled: boolean,
  onChange: (change: LiveChange) => void,
): RealtimeStatus {
  const [status, setStatus] = useState<RealtimeStatus>('stopped');
  const latest = useRef(onChange);
  latest.current = onChange;

  useEffect(() => {
    if (!enabled || typeof WebSocket === 'undefined') {
      setStatus('stopped');
      return;
    }
    let pending: LiveChange | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const queue = (change: LiveChange) => {
      pending = {
        table: change.table || (pending?.table ?? false),
        orders: change.orders || (pending?.orders ?? false),
        help: change.help || (pending?.help ?? false),
      };
      timer ??= setTimeout(() => {
        timer = null;
        const next = pending;
        pending = null;
        if (next) latest.current(next);
      }, COALESCE_MS);
    };
    const client = createRealtimeClient({
      url: realtimeSocketUrl(window.location, '/guest'),
      open: (url, on) => {
        const ws = new WebSocket(url);
        ws.onopen = () => on.open();
        ws.onmessage = (e: MessageEvent<unknown>) => on.message(e.data);
        ws.onclose = (e) => on.close(e.code);
        return ws;
      },
      timers: { set: (run, ms) => setTimeout(run, ms), clear: (id) => clearTimeout(id as number) },
      onStatus: setStatus,
      onMessage: (message) =>
        queue(message.type === 'hello' ? EVERYTHING : changeFor(message.event.type)),
      shouldReconnect: (code) => {
        if (code === REALTIME_CLOSE.LEFT || code === REALTIME_CLOSE.CLOSED) {
          // No longer at this table: the table panel reads the guest's place again.
          queue({ ...NOTHING, table: true });
          return false;
        }
        return true;
      },
    });
    return () => {
      client.stop();
      if (timer !== null) clearTimeout(timer);
    };
  }, [enabled]);

  return status;
}
