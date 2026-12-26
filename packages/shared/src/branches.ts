import { z } from 'zod';
import { STAFF_ALERT_MODES, type StaffAlertMode } from './staff';
import { phoneE164Schema } from './auth';
import { orderRadiusSchema, outletLocationSchema, type GeoPoint } from './location';

/**
 * Branches: the physical outlets of a restaurant. GST registration is per state, so the
 * GSTIN and the state live on the branch (decision D-015).
 */

export const BRANCH_STATUSES = ['active', 'archived'] as const;
export type BranchStatus = (typeof BRANCH_STATUSES)[number];

/**
 * GST state codes (first two digits of a GSTIN). Codes 25 (Daman & Diu, merged into 26 in
 * 2020) and 28 (undivided Andhra Pradesh) are no longer issued, so they are not offered.
 */
export const INDIAN_STATES = [
  ['01', 'Jammu and Kashmir'],
  ['02', 'Himachal Pradesh'],
  ['03', 'Punjab'],
  ['04', 'Chandigarh'],
  ['05', 'Uttarakhand'],
  ['06', 'Haryana'],
  ['07', 'Delhi'],
  ['08', 'Rajasthan'],
  ['09', 'Uttar Pradesh'],
  ['10', 'Bihar'],
  ['11', 'Sikkim'],
  ['12', 'Arunachal Pradesh'],
  ['13', 'Nagaland'],
  ['14', 'Manipur'],
  ['15', 'Mizoram'],
  ['16', 'Tripura'],
  ['17', 'Meghalaya'],
  ['18', 'Assam'],
  ['19', 'West Bengal'],
  ['20', 'Jharkhand'],
  ['21', 'Odisha'],
  ['22', 'Chhattisgarh'],
  ['23', 'Madhya Pradesh'],
  ['24', 'Gujarat'],
  ['26', 'Dadra and Nagar Haveli and Daman and Diu'],
  ['27', 'Maharashtra'],
  ['29', 'Karnataka'],
  ['30', 'Goa'],
  ['31', 'Lakshadweep'],
  ['32', 'Kerala'],
  ['33', 'Tamil Nadu'],
  ['34', 'Puducherry'],
  ['35', 'Andaman and Nicobar Islands'],
  ['36', 'Telangana'],
  ['37', 'Andhra Pradesh'],
  ['38', 'Ladakh'],
  ['97', 'Other Territory'],
] as const;
export type StateCode = (typeof INDIAN_STATES)[number][0];
export const STATE_CODES = INDIAN_STATES.map(([code]) => code) as [StateCode, ...StateCode[]];

/**
 * GSTIN layout: 2-digit state code, 10-character PAN (5 letters, 4 digits, 1 letter),
 * entity number (1-9 or A-Z), 'Z', and a mod-36 check character.
 */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const GSTIN_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The check character for the first 14 characters of a GSTIN. */
export function gstinCheckCharacter(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_CHARSET.indexOf(first14.charAt(i)) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARSET.charAt((36 - (sum % 36)) % 36);
}

/** Format and check character. Does not prove the GSTIN is registered (that needs the GST portal). */
export function isValidGstin(value: string): boolean {
  return GSTIN_PATTERN.test(value) && gstinCheckCharacter(value) === value.charAt(14);
}

/** Short branch code used on screens and (later) invoice prefixes, e.g. `BLR-01`. */
export const BRANCH_CODE_PATTERN = /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
export const BRANCH_CODE_MIN_LENGTH = 2;
export const BRANCH_CODE_MAX_LENGTH = 16;

export const branchCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(BRANCH_CODE_MIN_LENGTH, `Code must be at least ${BRANCH_CODE_MIN_LENGTH} characters`)
  .max(BRANCH_CODE_MAX_LENGTH, `Code must be at most ${BRANCH_CODE_MAX_LENGTH} characters`)
  .regex(BRANCH_CODE_PATTERN, 'Use letters, digits and single hyphens, e.g. BLR-01');

export const gstinSchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(isValidGstin, 'Enter a valid 15-character GSTIN');

const text = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);

const optionalText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be at most ${max} characters`)
    .transform((v) => (v === '' ? null : v));

const branchFields = {
  name: text('Outlet name', 120),
  code: branchCodeSchema,
  addressLine1: text('Address', 200),
  addressLine2: optionalText('Address line 2', 200).nullable(),
  city: text('City', 100),
  stateCode: z.enum(STATE_CODES, 'Choose a state'),
  postalCode: z
    .string()
    .trim()
    .regex(/^[1-9][0-9]{5}$/, 'Enter a 6-digit PIN code'),
  phone: phoneE164Schema.nullable(),
  gstin: gstinSchema.nullable(),
};

/** The GSTIN must belong to the branch's state. */
export const GSTIN_STATE_MISMATCH = 'GSTIN does not belong to the selected state';

export const createBranchSchema = z
  .strictObject({
    ...branchFields,
    addressLine2: branchFields.addressLine2.optional(),
    phone: branchFields.phone.optional(),
    gstin: branchFields.gstin.optional(),
  })
  .superRefine((b, ctx) => {
    if (b.gstin && b.gstin.slice(0, 2) !== b.stateCode) {
      ctx.addIssue({ code: 'custom', path: ['gstin'], message: GSTIN_STATE_MISMATCH });
    }
  });
export type CreateBranchInput = z.infer<typeof createBranchSchema>;

/** Partial update; `null` clears an optional field. The service re-checks GSTIN vs state. */
export const updateBranchSchema = z
  .strictObject(branchFields)
  .partial()
  .refine((b) => Object.keys(b).length > 0, 'Nothing to update');
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;

export type BranchDto = {
  id: string;
  name: string;
  code: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  stateCode: string;
  postalCode: string;
  phone: string | null;
  gstin: string | null;
  status: BranchStatus;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

/**
 * How an outlet treats orders from guests' phones (Task 3.2):
 * - `staff`: each order waits on the counter screen until staff confirm it (the default);
 * - `auto`: orders are confirmed as soon as they are placed.
 * Only confirmed orders go on to the kitchen (Task 3.3).
 */
export const ORDER_CONFIRMATION_MODES = ['staff', 'auto'] as const;
export type OrderConfirmationMode = (typeof ORDER_CONFIRMATION_MODES)[number];
export const DEFAULT_ORDER_CONFIRMATION: OrderConfirmationMode = 'staff';

/** Any subset of the settings; the rest stay as they are. */
export const updateBranchSettingsSchema = z
  .strictObject({
    orderConfirmation: z.enum(ORDER_CONFIRMATION_MODES).optional(),
    /** Give tables to an on-duty waiter automatically when guests sit down or order (D-210). */
    autoAssignWaiters: z.boolean().optional(),
    staffAlerts: z.enum(STAFF_ALERT_MODES).optional(),
    /** Print the UPI code on this outlet's bills (D-248); needs the restaurant's UPI ID. */
    upiQrOnBills: z.boolean().optional(),
    /** Guests' phones order only within `orderRadiusM` of `location` (D-249). */
    locationOrdering: z.boolean().optional(),
    location: outletLocationSchema.optional(),
    orderRadiusM: orderRadiusSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Change at least one setting');
export type UpdateBranchSettingsInput = z.infer<typeof updateBranchSettingsSchema>;

/** An outlet's settings; defaults until someone changes them (`updatedAt` null). */
export type BranchSettingsDto = {
  branchId: string;
  orderConfirmation: OrderConfirmationMode;
  autoAssignWaiters: boolean;
  staffAlerts: StaffAlertMode;
  upiQrOnBills: boolean;
  locationOrdering: boolean;
  /** Where the outlet is; null until set. */
  location: GeoPoint | null;
  orderRadiusM: number;
  updatedAt: number | null;
  updatedBy: { userId: string; displayName: string } | null;
};
