import type { ReactNode } from 'react';

/** The messages on screen, newest last. A plain store, so any code can add to it. */
export type Toast = {
  id: string;
  kind: 'error' | 'success' | 'info';
  content: ReactNode;
  action?: { label: string; run: () => void } | undefined;
  /** On its way out: kept until its exit transition has played. */
  leaving: boolean;
};

const MAX_SHOWN = 3;
export const EXIT_MS = 160;

let toasts: readonly Toast[] = [];
let next = 0;
const listeners = new Set<() => void>();

function set(value: readonly Toast[]) {
  toasts = value;
  listeners.forEach((l) => l());
}

export const readToasts = () => toasts;
export function subscribeToasts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Shows a message. The same `id` replaces the message it names instead of adding one. */
export function addToast(toast: Omit<Toast, 'id' | 'leaving'> & { id?: string }): string {
  const id = toast.id ?? `t${(next += 1)}`;
  // A new answer replaces the last one of its kind: two "saved" messages say nothing more.
  const kept = toasts.filter((t) => t.id !== id && (toast.id !== undefined || !isAnswer(t)));
  set([...kept, { ...toast, id, leaving: false }].slice(-MAX_SHOWN));
  return id;
}

/** A message `useNotice()` added: one at a time, like the line it replaces. */
const isAnswer = (t: Toast) => /^t\d+$/.test(t.id);

export function dismissToast(which: (t: Toast) => boolean): void {
  const going = new Set(toasts.filter((t) => !t.leaving && which(t)).map((t) => t.id));
  if (going.size === 0) return;
  set(toasts.map((t) => (going.has(t.id) ? { ...t, leaving: true } : t)));
  setTimeout(() => set(toasts.filter((t) => !(t.leaving && going.has(t.id)))), EXIT_MS);
}
