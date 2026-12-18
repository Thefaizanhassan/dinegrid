import type { GuestOrderDto } from '@dinegrid/shared';

/**
 * Order tracking (D-214): where an order stands, worked out only from what the server says
 * (`status`, and `progress` from the kitchen lines). Orders at DineGrid are placed at a
 * table, so the steps are the dine-in ones; nothing here guesses or animates ahead.
 */
export const TRACK_STEPS = ['placed', 'confirmed', 'preparing', 'ready', 'served'] as const;
export type TrackStep = (typeof TRACK_STEPS)[number];

export const TRACK_STEP_TEXT: Record<TrackStep, string> = {
  placed: 'Order placed',
  confirmed: 'Confirmed',
  preparing: 'Being prepared',
  ready: 'Ready to serve',
  served: 'Served',
};

export type StepState = 'done' | 'current' | 'upcoming' | 'stopped';

export type Tracking = {
  /** The headline: what is happening now. */
  title: string;
  /** One sentence on what it means for the guest. */
  detail: string;
  /** A turned-down order stops the steps; a served one completes them. */
  outcome: 'active' | 'completed' | 'rejected';
  steps: { step: TrackStep; label: string; state: StepState }[];
};

type Trackable = Pick<
  GuestOrderDto,
  'status' | 'progress' | 'rejectReason' | 'confirmedAutomatically'
>;

/**
 * The step the order is at now; every step before it is done. A placed order waits to be
 * confirmed; a confirmed one waits for (or is in) the kitchen; a ready one waits to be served.
 */
function current(order: Trackable): number {
  if (order.status === 'placed' || order.status === 'rejected') return 1;
  switch (order.progress) {
    case 'ready':
      return 3;
    case 'served':
      return TRACK_STEPS.length;
    default:
      // Confirmed: in the kitchen's queue, being cooked (or the outlet has no kitchen screen).
      return 2;
  }
}

export function trackOrder(order: Trackable): Tracking {
  const at = current(order);
  if (order.status === 'rejected') {
    return {
      title: 'Not accepted',
      detail: order.rejectReason
        ? `The restaurant could not take this order: ${order.rejectReason}`
        : 'The restaurant could not take this order. Please ask a member of staff.',
      outcome: 'rejected',
      steps: TRACK_STEPS.map((step, i) => ({
        step,
        label: i === 1 ? 'Not accepted' : TRACK_STEP_TEXT[step],
        state: i === 0 ? 'done' : i === 1 ? 'stopped' : 'upcoming',
      })),
    };
  }
  const completed = order.progress === 'served';
  const steps = TRACK_STEPS.map((step, i) => ({
    step,
    label: TRACK_STEP_TEXT[step],
    state: (i < at ? 'done' : i === at ? 'current' : 'upcoming') as StepState,
  }));
  if (completed)
    return { title: 'Served', detail: 'Enjoy your meal!', outcome: 'completed', steps };
  return { ...headline(order), outcome: 'active', steps };
}

function headline(order: Trackable): { title: string; detail: string } {
  if (order.status === 'placed') {
    return {
      title: 'Waiting for the restaurant',
      detail: 'Your order has reached the staff. They will confirm it shortly.',
    };
  }
  if (order.progress === 'partially_ready') {
    return {
      title: 'Partly ready',
      detail: 'Some dishes are ready; the kitchen is finishing the rest.',
    };
  }
  switch (order.progress) {
    case 'preparing':
      return { title: 'Being prepared', detail: 'The kitchen is cooking your order.' };
    case 'ready':
      return { title: 'Ready to serve', detail: 'Your food is on its way to your table.' };
    default:
      return {
        title: order.confirmedAutomatically ? 'Order confirmed' : 'Confirmed by the staff',
        detail: 'It is with the kitchen and will be started soon.',
      };
  }
}

/** Orders still on their way: not turned down and not yet served. */
export function isActive(order: Pick<GuestOrderDto, 'status' | 'progress'>): boolean {
  return order.status !== 'rejected' && order.progress !== 'served';
}
