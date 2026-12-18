import { describe, expect, it } from 'vitest';
import { isActive, trackOrder } from './tracking';

const order = (over: Partial<Parameters<typeof trackOrder>[0]> = {}) => ({
  status: 'placed' as const,
  progress: null,
  rejectReason: null,
  confirmedAutomatically: false,
  ...over,
});

const states = (o: Parameters<typeof trackOrder>[0]) => trackOrder(o).steps.map((s) => s.state);

describe('order tracking (D-214)', () => {
  it('follows the server: placed, confirmed, in the kitchen, ready, served', () => {
    expect(states(order())).toEqual(['done', 'current', 'upcoming', 'upcoming', 'upcoming']);
    expect(trackOrder(order()).title).toBe('Waiting for the restaurant');

    const confirmed = order({ status: 'confirmed' });
    expect(states(confirmed)).toEqual(['done', 'done', 'current', 'upcoming', 'upcoming']);
    expect(trackOrder(confirmed).title).toBe('Confirmed by the staff');
    expect(trackOrder({ ...confirmed, confirmedAutomatically: true }).title).toBe(
      'Order confirmed',
    );
    expect(states({ ...confirmed, progress: 'queued' })).toEqual(states(confirmed));

    expect(states({ ...confirmed, progress: 'preparing' })).toEqual(states(confirmed));
    expect(trackOrder({ ...confirmed, progress: 'preparing' }).title).toBe('Being prepared');
    expect(trackOrder({ ...confirmed, progress: 'partially_ready' }).title).toBe('Partly ready');
    expect(states({ ...confirmed, progress: 'ready' })).toEqual([
      'done',
      'done',
      'done',
      'current',
      'upcoming',
    ]);
    const served = trackOrder({ ...confirmed, progress: 'served' });
    expect(served.outcome).toBe('completed');
    expect(served.steps.every((s) => s.state === 'done')).toBe(true);
  });

  it('stops at a turned-down order and says why', () => {
    const t = trackOrder(order({ status: 'rejected', rejectReason: 'Kitchen closed' }));
    expect(t.outcome).toBe('rejected');
    expect(t.detail).toContain('Kitchen closed');
    expect(t.steps.map((s) => s.state)).toEqual([
      'done',
      'stopped',
      'upcoming',
      'upcoming',
      'upcoming',
    ]);
    expect(t.steps[1]?.label).toBe('Not accepted');
  });

  it('counts only orders still on their way as active', () => {
    expect(isActive({ status: 'placed', progress: null })).toBe(true);
    expect(isActive({ status: 'confirmed', progress: 'ready' })).toBe(true);
    expect(isActive({ status: 'confirmed', progress: 'served' })).toBe(false);
    expect(isActive({ status: 'rejected', progress: null })).toBe(false);
  });
});
