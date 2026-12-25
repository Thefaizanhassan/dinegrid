import { z } from 'zod';
import type { BillStatus } from './billing';
import { mobileSchema } from './customers';
import type { LoyaltyEntryDto } from './loyalty';
import type { FeedbackDto } from './reviews';
import { GUEST_NAME_MAX_LENGTH } from './dining';

/**
 * Customers as the restaurant sees them (Task 6.1, D-236): people who verified their number
 * at a table, and people staff added by phone. Each restaurant has its own; none sees
 * another's. A member limited to some outlets sees the customers of those outlets, with the
 * visits and spending there.
 */

export const CUSTOMER_NOTE_MAX = 500;
export const CUSTOMERS_PAGE = 50;

/** Groups worked out from visits and spending; a customer can be in several, or in none. */
export const CUSTOMER_SEGMENTS = ['new', 'regular', 'frequent', 'high_value', 'inactive'] as const;
export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number];
export const SEGMENT_RULES = {
  /** No visit for this long makes a customer inactive; until then one visit makes them new. */
  inactiveAfterDays: 60,
  regularVisits: 3,
  /** This many visits within `frequentDays`. */
  frequentVisits: 4,
  frequentDays: 90,
  highValueMinor: 1_000_000,
} as const;
export const SEGMENT_LABELS: Record<CustomerSegment, string> = {
  new: 'New',
  regular: 'Regular',
  frequent: 'Frequent',
  high_value: 'High value',
  inactive: 'Inactive',
};
export const SEGMENT_HINTS: Record<CustomerSegment, string> = {
  new: `One visit, in the last ${SEGMENT_RULES.inactiveAfterDays} days`,
  regular: `${SEGMENT_RULES.regularVisits} visits or more`,
  frequent: `${SEGMENT_RULES.frequentVisits} visits or more in ${SEGMENT_RULES.frequentDays} days`,
  high_value: `Spent ₹${(SEGMENT_RULES.highValueMinor / 100).toLocaleString('en-IN')} or more`,
  inactive: `No visit for ${SEGMENT_RULES.inactiveAfterDays} days`,
};

const DAY_MS = 86_400_000;

export function segmentsOf(
  s: { visits: number; recentVisits: number; spentMinor: number; lastVisitAt: number | null },
  now: number,
): CustomerSegment[] {
  const inactive =
    s.lastVisitAt !== null && s.lastVisitAt < now - SEGMENT_RULES.inactiveAfterDays * DAY_MS;
  const all: [CustomerSegment, boolean][] = [
    ['new', s.visits === 1 && !inactive],
    ['regular', s.visits >= SEGMENT_RULES.regularVisits],
    ['frequent', s.recentVisits >= SEGMENT_RULES.frequentVisits],
    ['high_value', s.spentMinor >= SEGMENT_RULES.highValueMinor],
    ['inactive', inactive],
  ];
  return all.filter(([, on]) => on).map(([segment]) => segment);
}

/** A customer's name as staff type it: blank is none. */
export const customerNameSchema = z
  .string()
  .trim()
  .max(GUEST_NAME_MAX_LENGTH, `Keep it under ${GUEST_NAME_MAX_LENGTH} characters`)
  .regex(/^[\p{L}\p{M}\p{N} .'-]*$/u, 'Use letters, numbers and spaces only')
  .nullable()
  .transform((v) => (v === '' ? null : v));

export const lookupCustomerSchema = z.strictObject({ phone: mobileSchema });
export type LookupCustomerInput = z.infer<typeof lookupCustomerSchema>;

/** Add a customer by phone; a number already known answers with that customer. */
export const createCustomerSchema = z.strictObject({
  phone: mobileSchema,
  name: customerNameSchema,
});
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;

export const updateCustomerSchema = z.strictObject({
  name: customerNameSchema,
  note: z
    .string()
    .trim()
    .max(CUSTOMER_NOTE_MAX, `Keep it under ${CUSTOMER_NOTE_MAX} characters`)
    .nullable()
    .transform((v) => (v === '' ? null : v)),
  /** Staff record what the customer said; the customer can change it on their phone. */
  marketingOptIn: z.boolean(),
});
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;

export const CUSTOMER_SORTS = ['recent', 'spent', 'visits'] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];

export type CustomerRowDto = {
  id: string;
  name: string | null;
  phoneMasked: string;
  verified: boolean;
  marketingOptIn: boolean;
  visits: number;
  lastVisitAt: number | null;
  /** Paid less refunds, on bills with this customer. */
  spentMinor: number;
  points: number;
  segments: CustomerSegment[];
};

export type CustomerListDto = { customers: CustomerRowDto[]; total: number };

export type CustomerProfileDto = CustomerRowDto & {
  /** In full, to call them: only for members who may see customers. */
  phone: string;
  note: string | null;
  since: number;
  prefersVeg: boolean;
  tier: string | null;
  averageMinor: number | null;
  favourites: { name: string; quantity: number }[];
  bills: {
    id: string;
    diningSessionId: string;
    invoiceNumber: string;
    branchName: string;
    issuedAt: number;
    totalMinor: number;
    status: BillStatus;
    couponCode: string | null;
  }[];
  points: number;
  ledger: LoyaltyEntryDto[];
  feedback: Pick<FeedbackDto, 'id' | 'rating' | 'kind' | 'message' | 'createdAt' | 'status'>[];
};
