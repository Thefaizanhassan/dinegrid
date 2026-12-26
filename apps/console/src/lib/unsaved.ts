import { useCallback, useEffect, useRef } from 'react';
import { useBlocker } from 'react-router';
import { confirmAction } from '../components/Dialog';

/** Work on screen that leaving would lose. Module-level, so signing out can ask as well. */
const open = new Set<object>();

export function hasUnsavedWork(): boolean {
  return open.size > 0;
}

/** Asks before unsaved work is thrown away; true when there is none or the person agrees. */
export async function confirmLosingWork(): Promise<boolean> {
  if (!hasUnsavedWork()) return true;
  return confirmAction({
    title: 'Leave without saving?',
    body: 'What you entered on this page will be lost.',
    confirmLabel: 'Leave',
    cancelLabel: 'Stay',
    danger: true,
  });
}

/**
 * Protects what a person entered. While `dirty` is true, moving to another page, signing out
 * or closing the tab asks first. Call the returned function once the work is saved, before
 * going to another page yourself.
 */
export function useUnsavedWork(dirty: boolean): () => void {
  const token = useRef({}).current;
  const clear = useCallback(() => void open.delete(token), [token]);

  useEffect(() => {
    if (!dirty) return;
    open.add(token);
    const onLeave = (e: BeforeUnloadEvent) => {
      if (open.has(token)) e.preventDefault();
    };
    window.addEventListener('beforeunload', onLeave);
    return () => {
      window.removeEventListener('beforeunload', onLeave);
      open.delete(token);
    };
  }, [dirty, token]);

  // Filters kept in the address do not leave the page, so only a new path asks.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      open.has(token) && currentLocation.pathname !== nextLocation.pathname,
  );
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    let current = true;
    void confirmLosingWork().then((leave) => {
      if (!current) return;
      if (leave) {
        open.delete(token);
        blocker.proceed();
      } else blocker.reset();
    });
    return () => {
      current = false;
    };
  }, [blocker, token]);

  return clear;
}
