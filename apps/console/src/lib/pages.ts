import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from './api';
import { startBusy } from './busy';
import type { Loadable } from './hooks';

export type Page<T> = { items: T[]; next: string | null };

/**
 * A long list read a page at a time: the first page on mount and whenever `deps` change,
 * the next with `more()`. While a new filter loads, the old rows stay until the answer
 * comes, and an answer to a filter that has been changed since is dropped.
 */
export function usePages<T>(
  load: (cursor: string | null, signal: AbortSignal) => Promise<Page<T>>,
  deps: readonly unknown[],
): Loadable & { items: T[]; next: string | null; more: () => void } {
  const [data, setData] = useState<Page<T> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(load);
  latest.current = load;
  const running = useRef<AbortController | null>(null);
  // Where the last request started, so trying again repeats that page and not the first.
  const at = useRef<string | null>(null);

  const read = useCallback(async (after: string | null) => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    at.current = after;
    const finished = startBusy();
    setLoading(true);
    setError(null);
    try {
      const page = await latest.current(after, controller.signal);
      if (controller.signal.aborted) return;
      setData((prev) =>
        after && prev ? { ...page, items: [...prev.items, ...page.items] } : page,
      );
    } catch (e) {
      if (!controller.signal.aborted) setError(errorMessage(e));
    } finally {
      finished();
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void read(null);
    return () => running.current?.abort();
  }, [...deps, read]);

  const next = data?.next ?? null;
  return {
    data,
    items: data?.items ?? [],
    next,
    loading,
    error,
    reload: () => void read(error ? at.current : null),
    more: () => void read(next),
  };
}
