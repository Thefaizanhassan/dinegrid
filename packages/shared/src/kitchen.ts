import type { Fulfilment, OrderSource } from './channels';
import { z } from 'zod';
import type { FoodType } from './menu';

/**
 * Kitchen stations and the kitchen display (Task 3.3, architecture.md §12).
 *
 * Each outlet has its own stations ("Tandoor", "Bar"). A dish is routed to a station per
 * outlet; dishes with no route go to the outlet's default station, or to no station when
 * there is none (shown under "All stations"). When an order is confirmed, by staff or
 * automatically, each of its lines becomes a kitchen item at its station, in the same
 * batch as the confirmation. An item moves one step at a time: queued → preparing → ready →
 * served, and may go back one step (a tap by mistake); it never skips a step.
 */

export const STATION_STATUSES = ['active', 'archived'] as const;
export type StationStatus = (typeof STATION_STATUSES)[number];

export const STATION_NAME_MAX_LENGTH = 40;
/** Stations per outlet (active ones). */
export const STATIONS_PER_BRANCH_MAX = 20;
/** Routes sent in one request. */
export const STATION_ROUTES_MAX = 100;
/** Kitchen items moved in one request (a ticket at a station). */
export const KITCHEN_ITEMS_PER_CHANGE_MAX = 50;
/** Kitchen items the display reads at once. */
export const KITCHEN_VIEW_LIMIT = 300;

export const KITCHEN_ITEM_STATUSES = [
  /** Sent to the kitchen, not started. */
  'queued',
  'preparing',
  /** Waiting at the pass to be taken to the table. */
  'ready',
  'served',
] as const;
export type KitchenItemStatus = (typeof KITCHEN_ITEM_STATUSES)[number];

/** `from → to` is allowed when the two are next to each other: one step on, or one back. */
export function kitchenStep(
  from: KitchenItemStatus,
  to: KitchenItemStatus,
): 'forward' | 'back' | null {
  const a = KITCHEN_ITEM_STATUSES.indexOf(from);
  const b = KITCHEN_ITEM_STATUSES.indexOf(to);
  if (b === a + 1) return 'forward';
  if (b === a - 1) return 'back';
  return null;
}

/** The next step for an item, if any. */
export function nextKitchenStatus(status: KitchenItemStatus): KitchenItemStatus | null {
  return KITCHEN_ITEM_STATUSES[KITCHEN_ITEM_STATUSES.indexOf(status) + 1] ?? null;
}

/**
 * Who may make a step: taking an item to the table (or undoing that) is for front-of-house
 * staff (`order.serve`); the steps in the kitchen are for kitchen staff (`kitchen.update`).
 */
export function kitchenStepPermission(
  from: KitchenItemStatus,
  to: KitchenItemStatus,
): 'order.serve' | 'kitchen.update' {
  return from === 'served' || to === 'served' ? 'order.serve' : 'kitchen.update';
}

export const ORDER_PROGRESS = [
  'queued',
  'preparing',
  'partially_ready',
  'ready',
  'served',
] as const;
export type OrderProgress = (typeof ORDER_PROGRESS)[number];

/**
 * Where a confirmed order stands in the kitchen, worked out from its lines (never stored, so
 * it cannot disagree with them). `null` when no line is in the kitchen (an order waiting for
 * confirmation, turned down, or confirmed before kitchen items existed).
 */
export function orderProgress(lines: readonly (KitchenItemStatus | null)[]): OrderProgress | null {
  const items = lines.filter((s): s is KitchenItemStatus => s !== null);
  if (items.length === 0) return null;
  if (items.every((s) => s === 'served')) return 'served';
  const done = items.filter((s) => s === 'ready' || s === 'served').length;
  if (done === items.length) return 'ready';
  if (done > 0) return 'partially_ready';
  if (items.some((s) => s === 'preparing')) return 'preparing';
  return 'queued';
}

// ---------------------------------------------------------------- input

const stationName = z
  .string()
  .trim()
  .min(1, 'Station name is required')
  .max(
    STATION_NAME_MAX_LENGTH,
    `Station name must be at most ${STATION_NAME_MAX_LENGTH} characters`,
  );

export const createStationSchema = z.strictObject({
  name: stationName,
  isDefault: z.boolean().optional(),
});
export type CreateStationInput = z.infer<typeof createStationSchema>;

export const updateStationSchema = z
  .strictObject({ name: stationName, isDefault: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateStationInput = z.infer<typeof updateStationSchema>;

/** Routes for some dishes in one outlet; `stationId: null` removes the route (default station). */
export const setStationRoutesSchema = z.strictObject({
  routes: z
    .array(z.strictObject({ itemId: z.uuid('Choose a dish'), stationId: z.uuid().nullable() }))
    .min(1, 'Nothing to save')
    .max(STATION_ROUTES_MAX, `At most ${STATION_ROUTES_MAX} dishes at once`)
    .refine(
      (list) => new Set(list.map((r) => r.itemId)).size === list.length,
      'A dish is listed twice',
    ),
});
export type SetStationRoutesInput = z.infer<typeof setStationRoutesSchema>;

export const kitchenChangeSchema = z
  .strictObject({
    itemIds: z
      .array(z.uuid())
      .min(1, 'Choose at least one item')
      .max(KITCHEN_ITEMS_PER_CHANGE_MAX, `At most ${KITCHEN_ITEMS_PER_CHANGE_MAX} items at once`)
      .refine((list) => new Set(list).size === list.length, 'An item is listed twice'),
    from: z.enum(KITCHEN_ITEM_STATUSES),
    to: z.enum(KITCHEN_ITEM_STATUSES),
  })
  .refine((v) => kitchenStep(v.from, v.to) !== null, {
    message: 'Items move one step at a time',
    path: ['to'],
  });
export type KitchenChangeInput = z.infer<typeof kitchenChangeSchema>;

// ---------------------------------------------------------------- DTOs

export type StationDto = {
  id: string;
  branchId: string;
  name: string;
  /** Takes the dishes that have no route in this outlet. */
  isDefault: boolean;
  status: StationStatus;
  /** Dishes routed here in this outlet. */
  routedItems: number;
  /** Items in the kitchen at this station, not yet served. */
  openItems: number;
  createdAt: number;
  updatedAt: number;
};

export type StationRouteDto = { itemId: string; stationId: string };

export type StationsDto = { stations: StationDto[]; routes: StationRouteDto[] };

export type KitchenItemDto = {
  /** The order line's id. */
  id: string;
  orderId: string;
  stationId: string | null;
  status: KitchenItemStatus;
  itemName: string;
  variantName: string;
  /** Null for a platform dish not matched to the menu whose type is not known (D-215). */
  foodType: FoodType | null;
  quantity: number;
  addons: string[];
  note: string | null;
  queuedAt: number;
  startedAt: number | null;
  readyAt: number | null;
  version: number;
};

export type KitchenTicketDto = {
  orderId: string;
  number: number;
  /** Null for platform orders, which have no table (D-215). */
  tableCode: string | null;
  guestName: string | null;
  note: string | null;
  /** D-215: where the order came from and how it leaves. */
  source: OrderSource;
  fulfilment: Fulfilment;
  /** Platform orders: "Zomato", "Swiggy" or the other platform's name, and its order id. */
  platform: { name: string; externalOrderId: string; customerName: string | null } | null;
  /** When the order reached the kitchen (its confirmation). */
  queuedAt: number;
  items: KitchenItemDto[];
};

export type KitchenViewDto = {
  stations: StationDto[];
  /** Orders with items not yet served at the chosen station(s), oldest first. */
  tickets: KitchenTicketDto[];
  /** True when more items exist than the display reads at once. */
  truncated: boolean;
};
