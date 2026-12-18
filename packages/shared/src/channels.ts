import { z } from 'zod';
import { FOOD_TYPES } from './menu';
import { ORDER_LINE_QUANTITY_MAX, ORDER_LINES_MAX } from './order-pricing';

/**
 * Where an order came from and how it leaves the kitchen (D-215).
 *
 * The source says who sent the order: a guest's phone at the table (`dinegrid`), a member of
 * staff at the table (`staff`), or a food ordering platform. Fulfilment is separate: a
 * Zomato order can be delivered or picked up. Platform orders carry the platform's own order
 * id, are never billed or paid through DineGrid, and keep the platform's prices and totals
 * as reported.
 */
export const ORDER_SOURCES = ['dinegrid', 'staff', 'zomato', 'swiggy', 'other'] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

/** Sources that are food ordering platforms. */
export const PLATFORM_SOURCES = ['zomato', 'swiggy', 'other'] as const;
export type PlatformSource = (typeof PLATFORM_SOURCES)[number];

export const ORDER_SOURCE_LABELS: Record<OrderSource, string> = {
  dinegrid: 'Table QR',
  staff: 'Staff',
  zomato: 'Zomato',
  swiggy: 'Swiggy',
  other: 'Other platform',
};

export const isPlatformSource = (source: OrderSource): source is PlatformSource =>
  (PLATFORM_SOURCES as readonly string[]).includes(source);

export const FULFILMENT_TYPES = ['dine_in', 'takeaway', 'delivery'] as const;
export type Fulfilment = (typeof FULFILMENT_TYPES)[number];
export const FULFILMENT_LABELS: Record<Fulfilment, string> = {
  dine_in: 'Dine-in',
  takeaway: 'Pickup',
  delivery: 'Delivery',
};

/** How a platform order reached DineGrid: typed in by staff, or sent by a connected integration. */
export const CAPTURE_MODES = ['manual', 'integration'] as const;
export type CaptureMode = (typeof CAPTURE_MODES)[number];

/**
 * Payment of a platform order, as the platform reports it. DineGrid never takes payment for
 * these orders; `pay_at_pickup` is the one case where the restaurant collects, and staff
 * mark it `paid_at_pickup` when they have.
 */
export const PLATFORM_PAYMENT_STATUSES = [
  'paid_online',
  'cash_on_delivery',
  'pay_at_pickup',
  'paid_at_pickup',
  'unknown',
] as const;
export type PlatformPaymentStatus = (typeof PLATFORM_PAYMENT_STATUSES)[number];
export const PLATFORM_PAYMENT_LABELS: Record<PlatformPaymentStatus, string> = {
  paid_online: 'Paid to the platform',
  cash_on_delivery: 'Cash on delivery (platform collects)',
  pay_at_pickup: 'To be paid at pickup',
  paid_at_pickup: 'Paid at pickup',
  unknown: 'Not known',
};

export const PLATFORM_NAME_MAX_LENGTH = 40;
export const EXTERNAL_ORDER_ID_MAX_LENGTH = 64;
/** A platform's order id: letters, digits and - _ . / # (what Zomato and Swiggy show). */
export const EXTERNAL_ORDER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_./#-]*$/;
export const CUSTOMER_NAME_MAX_LENGTH = 80;
export const CUSTOMER_PHONE_MAX_LENGTH = 20;
export const PAYMENT_METHOD_MAX_LENGTH = 40;
export const STAFF_NOTE_MAX_LENGTH = 200;
export const CANCEL_REASON_MAX_LENGTH = 200;
export const PLATFORM_ITEM_NAME_MAX_LENGTH = 120;
export const PLATFORM_ITEM_REF_MAX_LENGTH = 64;
export const PLATFORM_MODIFIERS_MAX = 20;
/** One amount on a platform order: ₹1,00,000 at most. */
export const PLATFORM_AMOUNT_MAX_MINOR = 10_000_000;

const plain = (max: number, message: string) =>
  z
    .string(message)
    .trim()
    .min(1, message)
    .max(max, `Keep it under ${max} characters`)
    .refine((v) => !/\p{Cc}/u.test(v), 'Use plain text');

const optionalPlain = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max} characters`)
    .refine((v) => !/\p{Cc}/u.test(v), 'Use plain text')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const amount = (label: string) =>
  z
    .number(`Enter ${label}`)
    .int(`Enter ${label} in paise`)
    .min(0, `${label} cannot be negative`)
    .max(PLATFORM_AMOUNT_MAX_MINOR, `${label} is too large`);

export const externalOrderIdSchema = z
  .string('Enter the platform order id')
  .trim()
  .min(1, 'Enter the platform order id')
  .max(EXTERNAL_ORDER_ID_MAX_LENGTH, `Keep it under ${EXTERNAL_ORDER_ID_MAX_LENGTH} characters`)
  .regex(EXTERNAL_ORDER_ID_PATTERN, 'Use letters, digits and - _ . / # only');

/** A dish on a platform order, as the platform names and prices it. */
export const platformLineSchema = z.strictObject({
  /** The DineGrid dish it is, when known; the platform's name is kept either way. */
  itemId: z.uuid('Choose a dish').nullable().optional(),
  variantId: z.uuid('Choose a size').nullable().optional(),
  /** The platform's own id for the dish, used to remember the match (integrations). */
  platformItemRef: optionalPlain(PLATFORM_ITEM_REF_MAX_LENGTH),
  name: plain(PLATFORM_ITEM_NAME_MAX_LENGTH, 'Enter the dish name'),
  variantName: optionalPlain(PLATFORM_ITEM_NAME_MAX_LENGTH),
  /** Needed when the dish is not matched to the menu; taken from the menu otherwise. */
  foodType: z.enum(FOOD_TYPES).nullable().optional(),
  quantity: z
    .number('Enter a quantity')
    .int('Enter a whole number')
    .min(1, 'At least 1')
    .max(ORDER_LINE_QUANTITY_MAX, `At most ${ORDER_LINE_QUANTITY_MAX}`),
  /** Price of one, with its modifiers, as the platform charged it. */
  unitPriceMinor: amount('the price'),
  modifiers: z
    .array(
      z.strictObject({
        name: plain(PLATFORM_ITEM_NAME_MAX_LENGTH, 'Enter the add-on'),
        priceMinor: amount('the add-on price').default(0),
      }),
    )
    .max(PLATFORM_MODIFIERS_MAX, `At most ${PLATFORM_MODIFIERS_MAX} add-ons`)
    .default([]),
  /** The customer's instruction for this dish. */
  note: optionalPlain(100),
});
export type PlatformLineInput = z.infer<typeof platformLineSchema>;

/** The order itself, the same for staff typing it in and for an integration sending it. */
export const platformOrderBodySchema = z.strictObject({
  externalOrderId: externalOrderIdSchema,
  fulfilment: z.enum(FULFILMENT_TYPES).default('delivery'),
  customerName: optionalPlain(CUSTOMER_NAME_MAX_LENGTH),
  customerPhone: z
    .string()
    .trim()
    .max(CUSTOMER_PHONE_MAX_LENGTH, 'Enter a shorter phone number')
    .regex(/^[0-9+ ()X*-]*$/, 'Use digits only')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  lines: z
    .array(platformLineSchema)
    .min(1, 'Add at least one dish')
    .max(ORDER_LINES_MAX, `An order can have at most ${ORDER_LINES_MAX} lines`),
  taxMinor: amount('the tax').default(0),
  discountMinor: amount('the discount').default(0),
  deliveryChargeMinor: amount('the delivery charge').default(0),
  packagingChargeMinor: amount('the packaging charge').default(0),
  /** The total the platform shows; refused when the amounts do not add up to it. */
  totalMinor: amount('the total'),
  paymentStatus: z.enum(PLATFORM_PAYMENT_STATUSES).default('unknown'),
  paymentMethod: optionalPlain(PAYMENT_METHOD_MAX_LENGTH),
  /** The customer's instructions for the whole order. */
  note: optionalPlain(200),
});
export type PlatformOrderBody = z.infer<typeof platformOrderBodySchema>;

/** Staff type in an order taken on a platform's own tablet or app (`order.external.capture`). */
export const captureOrderSchema = platformOrderBodySchema.extend({
  branchId: z.uuid('Choose an outlet'),
  source: z.enum(PLATFORM_SOURCES, 'Choose the platform'),
  /** Required for `other`: the platform's name ("Magicpin"). */
  platformName: optionalPlain(PLATFORM_NAME_MAX_LENGTH),
  /** For staff only: never shown to the customer or sent to the platform. */
  staffNote: optionalPlain(STAFF_NOTE_MAX_LENGTH),
});
export type CaptureOrderInput = z.infer<typeof captureOrderSchema>;

export const cancelOrderSchema = z.strictObject({
  reason: plain(CANCEL_REASON_MAX_LENGTH, 'Give a reason'),
});
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;

export const platformPaymentSchema = z.strictObject({
  paymentStatus: z.enum(PLATFORM_PAYMENT_STATUSES),
});

/**
 * Adds up a platform order: dishes, then tax and charges, less the discount. The order is
 * refused when this differs from the total the platform reported, rather than changed.
 */
export function platformTotals(input: {
  lines: readonly { quantity: number; unitPriceMinor: number }[];
  taxMinor: number;
  discountMinor: number;
  deliveryChargeMinor: number;
  packagingChargeMinor: number;
}): { subtotalMinor: number; totalMinor: number } {
  const subtotalMinor = input.lines.reduce((sum, l) => sum + l.quantity * l.unitPriceMinor, 0);
  return {
    subtotalMinor,
    totalMinor:
      subtotalMinor +
      input.taxMinor +
      input.deliveryChargeMinor +
      input.packagingChargeMinor -
      input.discountMinor,
  };
}

/** The display name of a platform order's source. */
export function platformName(source: PlatformSource, other: string | null | undefined): string {
  if (source === 'other') return other?.trim() || ORDER_SOURCE_LABELS.other;
  return ORDER_SOURCE_LABELS[source];
}

/** What staff see of a platform order beyond an ordinary one. */
export type PlatformOrderInfo = {
  /** "Zomato", "Swiggy" or the other platform's name. */
  name: string;
  externalOrderId: string;
  capture: CaptureMode;
  customerName: string | null;
  customerPhone: string | null;
  paymentStatus: PlatformPaymentStatus;
  paymentMethod: string | null;
  discountMinor: number;
  deliveryChargeMinor: number;
  packagingChargeMinor: number;
  staffNote: string | null;
};
