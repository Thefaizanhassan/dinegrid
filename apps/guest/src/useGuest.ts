import type { GuestOrderDto, GuestOrdersDto, GuestStateDto } from '@dinegrid/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getJson } from './api';
import { Freshness } from './fresh';

/** While an order waits for the staff and the phone is not live, look again this often. */
const WAITING_REFRESH_MS = 20_000;

/**
 * The guest's place at the table (Task 2.7), read from the server (the place itself is an
 * HttpOnly cookie). The app shell owns it (D-214) so the table, the account and the bottom
 * bar all see the same state. `version` changes when a live update says the table changed.
 */
export function useGuest(enabled: boolean, version: number) {
  const [state, show] = useState<GuestStateDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fresh = useRef(new Freshness()).current;
  /** What the server answered to something the guest just did (joined, renamed, left). */
  const setState = useCallback(
    (next: GuestStateDto | null) => {
      fresh.changed();
      show(next);
    },
    [fresh],
  );

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        show(await fresh.read(() => getJson<GuestStateDto>('/guest/session', signal)));
        setError(null);
      } catch (e) {
        if (!signal?.aborted) setError(errorText(e));
      }
    },
    [fresh],
  );

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [enabled, version, load]);

  // The table may have been closed by staff while the phone was put away.
  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [enabled, load]);

  return { state, error, setState, reload: load };
}

/**
 * Every order placed at this table in this visit, oldest first, as the server has them.
 * `version` changes when this phone placed an order or a live update says one changed;
 * while one waits and updates are not live, it is read again every 20 seconds.
 */
export function useTableOrders(enabled: boolean, version: number, live: boolean) {
  const [orders, setOrders] = useState<GuestOrderDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await getJson<GuestOrdersDto>('/guest/orders', signal);
      setOrders(data.orders);
      setError(null);
    } catch (e) {
      if (!signal?.aborted) setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setOrders(null);
      return;
    }
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [enabled, version, load]);

  const waiting = orders?.some((o) => o.status === 'placed') ?? false;
  useEffect(() => {
    if (!enabled || !waiting || live) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, WAITING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [enabled, waiting, live, load]);

  return { orders, error, reload: load };
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}
