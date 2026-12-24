import type { OrderProgress } from './kitchen';
import type { OrderStatus } from './orders';

/**
 * The table status engine (Task 3.5). A table's status on the floor is never stored: the
 * server works it out from the table's sitting, its orders (and their kitchen items) and the
 * guests' requests each time the floor is read, with `floorTableStatus` below, so it cannot
 * disagree with them.
 */

export const FLOOR_TABLE_STATUSES = [
  /** No guests, nothing pending: ready for the next guests. */
  'free',
  /** Guests have joined; nothing ordered yet (turned-down orders do not count). */
  'seated',
  /** An order waits for staff or is still in the kitchen or at the pass. */
  'ordered',
  /** Everything ordered has been served. */
  'served',
  /** A guest asked for the bill and nobody has closed the request yet. */
  'bill_requested',
  /** The sitting has just closed: the guests have left and the table is being cleared. */
  'closed',
] as const;
export type FloorTableStatus = (typeof FLOOR_TABLE_STATUSES)[number];

/** How long a table shows "closed" after its sitting closes, before it shows "free". */
export const TABLE_CLOSED_HOLD_MS = 5 * 60_000;

export const FLOOR_STATUS_TEXT: Record<FloorTableStatus, string> = {
  free: 'Free',
  seated: 'Seated',
  ordered: 'Ordered',
  served: 'Served',
  bill_requested: 'Bill requested',
  closed: 'Closed',
};

/** Where one order stands, for the table's status and its summary. */
export type OrderStage = 'waiting' | 'in_kitchen' | 'ready' | 'served';

/**
 * An order's stage; null for a turned-down order (it does not count). A confirmed order
 * without kitchen items (confirmed before the kitchen display existed, D-153) cannot be
 * followed, so it counts as served rather than keeping the table "ordered" for ever.
 */
export function orderStage(order: {
  status: OrderStatus;
  progress: OrderProgress | null;
}): OrderStage | null {
  if (order.status === 'rejected' || order.status === 'cancelled') return null;
  if (order.status === 'placed') return 'waiting';
  switch (order.progress) {
    case null:
    case 'served':
      return 'served';
    case 'ready':
    case 'partially_ready':
      return 'ready';
    case 'queued':
    case 'preparing':
      return 'in_kitchen';
  }
}

export type OrderStageCounts = Record<OrderStage, number>;

export function countStages(stages: readonly (OrderStage | null)[]): OrderStageCounts {
  const counts: OrderStageCounts = { waiting: 0, in_kitchen: 0, ready: 0, served: 0 };
  for (const stage of stages) if (stage) counts[stage]++;
  return counts;
}

export type FloorStatusInput = {
  /** The table's open sitting, if guests are there. */
  sitting: { orders: OrderStageCounts; billRequested: boolean } | null;
  /** When the table's latest sitting closed, if it has one. */
  lastClosedAt: number | null;
};

/**
 * The rules, in order: an open sitting is `bill_requested` while a bill request is open,
 * else `seated` with no orders, `ordered` while any order is not yet served, `served` when
 * all are. Without an open sitting a table is `closed` for `TABLE_CLOSED_HOLD_MS` after its
 * last sitting closed, then `free`.
 */
export function floorTableStatus(input: FloorStatusInput, now: number): FloorTableStatus {
  const { sitting } = input;
  if (sitting) {
    if (sitting.billRequested) return 'bill_requested';
    const { waiting, in_kitchen, ready, served } = sitting.orders;
    if (waiting + in_kitchen + ready + served === 0) return 'seated';
    return waiting + in_kitchen + ready > 0 ? 'ordered' : 'served';
  }
  if (input.lastClosedAt !== null && now < input.lastClosedAt + TABLE_CLOSED_HOLD_MS) {
    return 'closed';
  }
  return 'free';
}

/** One table on the floor view. */
export type FloorTableDto = {
  table: {
    id: string;
    code: string;
    seats: number;
    /** Where it stands on the floor plan (0 to 1,000 each way); null until it is arranged. */
    position: { x: number; y: number } | null;
  };
  status: FloorTableStatus;
  /** The open sitting: since when, and how many guests are at the table now. */
  sitting: { id: string; openedAt: number; guests: number } | null;
  waiter: { membershipId: string; displayName: string } | null;
  /** A guest called a waiter and nobody has closed the call yet. */
  waiterCalled: boolean;
  /** The open sitting's orders by stage (all zero without one). */
  orders: OrderStageCounts;
  /** For a `closed` table: when the sitting closed and when the table shows free again. */
  closedAt: number | null;
  freeAt: number | null;
};

export type FloorViewDto = {
  floors: { id: string; name: string; arrangedAt: number | null; tables: FloorTableDto[] }[];
  /** How many tables of the outlet are in each status. */
  counts: Record<FloorTableStatus, number>;
  /** When the server read it. */
  at: number;
  /** The next moment a status changes by time alone (a closed table turning free). */
  nextChangeAt: number | null;
};
