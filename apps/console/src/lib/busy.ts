import { useSyncExternalStore } from 'react';

/**
 * How many loads the person asked for are under way. The shell shows one thin bar for all of
 * them, so a page never inserts a "Loading…" line above a list that is already on screen.
 */
let count = 0;
const listeners = new Set<() => void>();

/** Marks one load as started; the returned function marks it as finished (once). */
export function startBusy(): () => void {
  count += 1;
  listeners.forEach((l) => l());
  let done = false;
  return () => {
    if (done) return;
    done = true;
    count -= 1;
    listeners.forEach((l) => l());
  };
}

export function isBusy(): boolean {
  return count > 0;
}

export function useBusy(): boolean {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, isBusy);
}
