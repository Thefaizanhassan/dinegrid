import {
  createRealtimeClient,
  realtimeSocketUrl,
  type RealtimeEventDto,
  type RealtimeEventType,
  type RealtimeStatus,
} from '@dinegrid/shared';
import { useEffect, useRef, useState } from 'react';

/** Events that arrive close together (a handover of ten tables) cause one refresh. */
const COALESCE_MS = 250;

/**
 * Live updates for one outlet (Task 3.1). Calls `onChange` with the events of the given
 * types that just arrived, or with an empty list when the screen should fetch everything
 * again (on connect and reconnect, as events may have been missed meanwhile). The server
 * only lets staff who can see the outlet connect; events say what changed, and the screen
 * fetches the data through the normal API.
 */
export function useBranchEvents(
  branchId: string | undefined,
  types: readonly RealtimeEventType[],
  onChange: (events: RealtimeEventDto[]) => void,
): RealtimeStatus {
  const [status, setStatus] = useState<RealtimeStatus>('connecting');
  const latest = useRef({ types, onChange });
  latest.current = { types, onChange };

  useEffect(() => {
    if (!branchId || typeof WebSocket === 'undefined') {
      setStatus('stopped');
      return;
    }
    let pending: RealtimeEventDto[] | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      const events = pending ?? [];
      pending = null;
      latest.current.onChange(events);
    };
    const client = createRealtimeClient({
      url: realtimeSocketUrl(window.location, `/branches/${encodeURIComponent(branchId)}`),
      open: (url, on) => {
        const ws = new WebSocket(url);
        ws.onopen = () => on.open();
        ws.onmessage = (e: MessageEvent<unknown>) => on.message(e.data);
        ws.onclose = (e) => on.close(e.code);
        return ws;
      },
      timers: { set: (run, ms) => setTimeout(run, ms), clear: (id) => clearTimeout(id as number) },
      onStatus: setStatus,
      onMessage: (message) => {
        if (message.type === 'hello') {
          pending = []; // fetch everything: wins over any single events waiting
        } else if (latest.current.types.includes(message.event.type)) {
          if (pending === null) pending = [message.event];
          else if (pending.length > 0) pending.push(message.event);
        } else {
          return;
        }
        timer ??= setTimeout(flush, COALESCE_MS);
      },
    });
    return () => {
      client.stop();
      if (timer !== null) clearTimeout(timer);
    };
  }, [branchId]);

  return status;
}

const STATUS_TEXT: Record<RealtimeStatus, string> = {
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Reconnecting…',
  stopped: 'Not live',
};

/** "Live" next to a page title, or why the page is not updating by itself. */
export function LiveStatus({ status }: { status: RealtimeStatus }) {
  return (
    <span
      className={`live live--${status}`}
      title={
        status === 'live'
          ? 'This page updates by itself.'
          : 'Not updating by itself right now: changes by others may be missing.'
      }
    >
      {STATUS_TEXT[status]}
    </span>
  );
}
