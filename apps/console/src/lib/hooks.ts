import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { errorMessage } from './api';
import { startBusy } from './busy';

/** What a page needs to show a load: see `LoadState` in components/ui. */
export type Loadable = {
  data: unknown;
  error: string | null;
  loading: boolean;
  reload: () => void;
};

/**
 * Loads data on mount (and when `deps` change); `reload()` fetches again. `refresh()` also
 * fetches again but without the loading state (live updates: the list stays as it is until
 * the new one arrives). `setData()` shows what a save answered; a load that was already under
 * way is older than that, so its answer is dropped and it is made again (D-244).
 *
 * `of` says whose data it is (an outlet, a record). Data of the previous one disappears in
 * the same moment `of` changes, so nobody acts on another outlet's orders while the new ones
 * load. Without it, the old data stays until the new data arrives (right for filters).
 */
export function useLoad<T>(
  load: (signal: AbortSignal) => Promise<T>,
  deps: unknown[] = [],
  { of }: { of?: string | null | undefined } = {},
) {
  const [held, hold] = useState<{ of: typeof of; data: T | undefined }>({ of, data: undefined });
  const [failed, fail] = useState<{ of: typeof of; error: string | null }>({ of, error: null });
  const data = held.of === of ? held.data : undefined;
  const error = failed.of === of ? failed.error : null;
  const show = useCallback(
    (next: SetStateAction<T | undefined>) =>
      hold((was) => {
        const before = was.of === of ? was.data : undefined;
        return { of, data: next instanceof Function ? next(before) : next };
      }),
    [of],
  );
  const setError = useCallback((next: string | null) => fail({ of, error: next }), [of]);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const quiet = useRef(false);
  const changes = useRef(0);

  const refresh = useCallback(() => {
    quiet.current = true;
    setVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const finished = quiet.current ? null : startBusy();
    if (!quiet.current) setLoading(true);
    quiet.current = false;
    const before = changes.current;
    load(controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setError(null);
        if (before === changes.current) show(value);
        else refresh();
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(e));
      })
      .finally(() => {
        finished?.();
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      finished?.();
      controller.abort();
    };
  }, [...deps, version]);

  const setData = useCallback(
    (next: SetStateAction<T | undefined>) => {
      changes.current += 1;
      show(next);
    },
    [show],
  );
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, setData, error, loading, reload, refresh };
}
