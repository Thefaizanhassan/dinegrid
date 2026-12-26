import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addToast, dismissToast, EXIT_MS, readToasts } from './toasts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  dismissToast(() => true);
  vi.runAllTimers();
  vi.useRealTimers();
});

describe('toasts', () => {
  it('keeps one answer at a time beside named messages', () => {
    addToast({ id: 'offline', kind: 'error', content: 'Offline' });
    addToast({ kind: 'success', content: 'One' });
    addToast({ kind: 'success', content: 'Two' });
    expect(readToasts().map((t) => t.content)).toEqual(['Offline', 'Two']);
  });
  it('replaces a message with the same name', () => {
    addToast({ id: 'x', kind: 'error', content: 'First' });
    addToast({ id: 'x', kind: 'error', content: 'Second' });
    expect(readToasts().map((t) => t.content)).toEqual(['Second']);
  });
  it('leaves after its exit has played, and a name used again meanwhile stays', () => {
    addToast({ id: 'x', kind: 'error', content: 'First' });
    dismissToast((t) => t.id === 'x');
    expect(readToasts()[0]?.leaving).toBe(true);
    addToast({ id: 'x', kind: 'error', content: 'Again' });
    vi.advanceTimersByTime(EXIT_MS);
    expect(readToasts().map((t) => t.content)).toEqual(['Again']);
  });
});
