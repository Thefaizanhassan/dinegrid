import { z } from 'zod';
import type { OrderConfirmationMode } from './branches';
import type { KitchenItemStatus, OrderProgress } from './kitchen';
import type { Fulfilment, OrderSource, PlatformOrderInfo } from './channels';
import { FULFILMENT_TYPES, ORDER_SOURCES } from './channels';
import { customerNameSchema } from './crm';
import { optionalMobileSchema } from './customers';
import { guestLocationSchema } from './location';
import type { FoodType } from './menu';
import { ORDER_LINE_QUANTITY_MAX, ORDER_LINES_MAX } from './order-pricing';

/**
 * Orders placed by guests from their phones (Task 2.9, architecture.md §7.2).
 *
 * The phone sends what was chosen (dish, size, add-ons, quantity, notes) and the total it
 * showed; the server prices the order from the outlet's current menu, refuses it when the
 * total differs, and stores a snapshot of every name, price and GST rate. Placing needs an
 * `Idempotency-Key` header, so a retried request never creates a second order.
 */

export * from './order-pricing';

export const ORDER_STATUSES = [
  /** Sent by the guest; staff have not looked at it yet. */
  'placed',
  /** Accepted by staff, or at once where the outlet confirms automatically (Task 3.2). */
  'confirmed',
  /** Turned down by staff, with a reason the guest sees. */
  'rejected',
  /** A platform order the platform or the customer called off (D-215); platform orders only. */
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** A new order waiting longer than this is flagged on the counter screen (Task 3.2). */
export const ORDER_WAIT_ALERT_MS = 5 * 60 * 1000;

export const ORDER_NOTE_MAX_LENGTH = 200;
export const ORDER_LINE_NOTE_MAX_LENGTH = 100;
export const ORDER_REJECT_REASON_MAX_LENGTH = 200;
/** Add-ons in one line: every group of an item at its largest. */
export const ORDER_LINE_ADDONS_MAX = 60;

/**
 * `Idempotency-Key` header: 16–64 letters, digits, `_` or `-` (a UUID fits). The guest app
 * makes one per order attempt and sends it again on retry.
 */
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
/** How long a key is remembered. */
export const IDEMPOTENCY_KEY_TTL_MS = 24 * 60 * 60 * 1000;

/** Free text from a guest: trimmed, blank becomes null, no control characters. */
const note = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep the note under ${max} characters`)
    .refine((v) => !/\p{Cc}/u.test(v), 'Use plain text')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const orderLineSchema = z.strictObject({
  itemId: z.uuid('Choose a dish'),
  variantId: z.uuid('Choose a size'),
  quantity: z
    .number('Enter a quantity')
    .int('Enter a whole number')
    .min(1, 'Order at least 1')
    .max(ORDER_LINE_QUANTITY_MAX, `Order at most ${ORDER_LINE_QUANTITY_MAX}`),
  addonOptionIds: z.array(z.uuid()).max(ORDER_LINE_ADDONS_MAX).default([]),
  note: note(ORDER_LINE_NOTE_MAX_LENGTH),
});

export const placeOrderSchema = z.strictObject({
  lines: z
    .array(orderLineSchema)
    .min(1, 'Add something to your order')
    .max(ORDER_LINES_MAX, `An order can have at most ${ORDER_LINES_MAX} lines`),
  note: note(ORDER_NOTE_MAX_LENGTH),
  /** The total the guest saw; the order is refused (409) if the server's total differs. */
  expectedTotalMinor: z.number().int().min(0),
  /** Needed where the outlet has an ordering area (D-249); used for that check only. */
  location: guestLocationSchema.optional(),
});
export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;

/**
 * Who a table's order is for, as staff type it (D-247): a name, a mobile number, or both.
 * The name is printed on the bill; a number brings a known customer's name back.
 */
export const orderCustomerSchema = z
  .strictObject({
    name: customerNameSchema,
    phone: optionalMobileSchema,
  })
  .refine((v) => v.name !== null || v.phone !== null, {
    path: ['name'],
    message: 'Enter a name or a mobile number',
  });
export type OrderCustomerInput = z.infer<typeof orderCustomerSchema>;

/** The customer a table is ordering for; the number is never shown in full. */
export type TableCustomerDto = { name: string | null; phoneMasked: string | null };

/**
 * Staff take an order at the table (Task 4.1): the same shape as a guest's order, and
 * optionally the customer. The total is the one the screen showed; the order is refused
 * (409) if the server's differs.
 */
export const takeOrderSchema = placeOrderSchema.omit({ location: true }).extend({
  /** Left out or null keeps the customer the table already has. */
  customer: orderCustomerSchema.nullable().optional(),
});
export type TakeOrderInput = z.infer<typeof takeOrderSchema>;

export const rejectOrderSchema = z.strictObject({
  reason: z
    .string('Give a reason')
    .trim()
    .min(1, 'Give a reason')
    .max(
      ORDER_REJECT_REASON_MAX_LENGTH,
      `Keep it under ${ORDER_REJECT_REASON_MAX_LENGTH} characters`,
    ),
});
export type RejectOrderInput = z.infer<typeof rejectOrderSchema>;

export const ORDER_LIST_FILTERS = ['placed', 'confirmed', 'rejected', 'cancelled', 'all'] as const;
export const orderListQuerySchema = z.strictObject({
  status: z.enum(ORDER_LIST_FILTERS).default('placed'),
  /** D-215: one source or fulfilment type only. */
  source: z.enum(ORDER_SOURCES).optional(),
  fulfilment: z.enum(FULFILMENT_TYPES).optional(),
});
export type OrderListQuery = z.infer<typeof orderListQuerySchema>;

// ---------------------------------------------------------------- DTOs

export type OrderLineDto = {
  id: string;
  /** The menu dish; null for a platform dish not matched to the menu (D-215). */
  itemId: string | null;
  itemName: string;
  variantName: string;
  /** Null only for an unmatched platform dish whose type the platform did not give. */
  foodType: FoodType | null;
  quantity: number;
  addons: { groupName: string; name: string; priceMinor: number; foodType: FoodType | null }[];
  unitPriceMinor: number;
  taxRateBps: number;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  note: string | null;
  /** Where the line stands in the kitchen; null until the order is confirmed (Task 3.3). */
  kitchenStatus: KitchenItemStatus | null;
};

export type OrderDto = {
  id: string;
  /** Running number in the outlet: "#42". */
  number: number;
  status: OrderStatus;
  branchId: string;
  /** D-215: who sent it, and how it leaves the kitchen. */
  source: OrderSource;
  fulfilment: Fulfilment;
  /** Platform orders only (Zomato, Swiggy, …); null otherwise. */
  platform: PlatformOrderInfo | null;
  /** The sitting and table; null for platform orders, which have no table. */
  diningSessionId: string | null;
  table: { id: string; code: string } | null;
  /** Who placed it from a phone: the guest's number and first name at the time; null when staff took it. */
  guest: { guestNumber: number; displayName: string | null } | null;
  /** The member of staff who took the order at the table (Task 4.1); null for phone orders. */
  takenBy: { userId: string; displayName: string } | null;
  lines: OrderLineDto[];
  note: string | null;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  taxInclusive: boolean;
  placedAt: number;
  decidedAt: number | null;
  /** Confirmed when placed, because the outlet does not ask staff to confirm (Task 3.2). */
  confirmedAutomatically: boolean;
  /** Staff only; null in the guest's view, and for orders confirmed automatically. */
  decidedBy: { userId: string; displayName: string } | null;
  rejectReason: string | null;
  /** When and why a platform order was called off (status `cancelled`). */
  cancelledAt: number | null;
  cancelReason: string | null;
  /** Worked out from the lines' kitchen states (`orderProgress`); null outside the kitchen. */
  progress: OrderProgress | null;
  version: number;
};

/** The guest's view: every order at their table, theirs marked. */
export type GuestOrderDto = Omit<
  OrderDto,
  | 'decidedBy'
  | 'takenBy'
  | 'platform'
  | 'table'
  | 'diningSessionId'
  | 'cancelledAt'
  | 'cancelReason'
> & {
  table: { id: string; code: string };
  diningSessionId: string;
  isYours: boolean;
  /** Taken by a member of staff at the table (their name is not shown to guests). */
  takenByStaff: boolean;
};
export type GuestOrdersDto = { orders: GuestOrderDto[] };

/** The counter screen of one outlet (Task 3.2). */
export type CounterDto = {
  orderConfirmation: OrderConfirmationMode;
  /** Orders waiting for staff, oldest first (at most 100). */
  waiting: OrderDto[];
  /** Since midnight in India (IST). */
  today: {
    /** Every order placed today, whatever its state now. */
    orders: number;
    /** Confirmed by staff or automatically. */
    confirmed: number;
    confirmedAutomatically: number;
    rejected: number;
    /** Platform orders called off (D-215). */
    cancelled: number;
    /** Received from food ordering platforms (D-215). */
    fromPlatforms: number;
  };
  openTables: number;
};
