import { describe, expect, it } from 'vitest';
import { isBusy, startBusy } from './busy';

describe('the shared busy count', () => {
  it('stays busy until every load has finished, and counts each finish once', () => {
    const a = startBusy();
    const b = startBusy();
    a();
    a();
    expect(isBusy()).toBe(true);
    b();
    expect(isBusy()).toBe(false);
  });
});
