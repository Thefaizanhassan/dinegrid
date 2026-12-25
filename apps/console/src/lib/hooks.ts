import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { errorMessage } from './api';

/**
 * Loads data on mount (and when `deps` change); `reload()` fetches again. `refresh()` also
 * fetches again but without the loading state (live updates: the list stays as it is until
 * the new one arrives). `setData()` shows what a save answered; a load that was already under
 * way is older than that, so its answer is dropped and it is made again (D-244).
 */
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[] = []) {
  const [data, show] = useState<T | undefined>();
  const [error, setError] = useState<string | null>(null);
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
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [...deps, version]);

  const setData = useCallback((next: SetStateAction<T | undefined>) => {
    changes.current += 1;
    show(next);
  }, []);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data, setData, error, loading, reload, refresh };
}
