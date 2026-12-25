import { z } from 'zod';
import { TAX_RATE_MAX_BPS, TAX_RATE_STEP_BPS } from './menu';
import type { OutletMenuDto } from './menu';
import { couponCodeSchema } from './coupons';
import { redeemPointsSchema, type BillCustomerDto, type BillOfferDto } from './loyalty';
import { allocate, bpsToPercent, fractionOf, percentOf, roundToNearest, sumMinor } from './money';
import type { PaymentDto, PaymentsTakenDto } from './payments';
import { upiIdSchema, upiPayeeNameSchema, type BillUpiDto } from './upi';
import type { TableCustomerDto } from './orders';
import type { CreditNoteDto, RefundDto, UnappliedOnlinePaymentDto } from './refunds';

/**
 * Bills and invoices (Tasks 4.2 and 4.3, architecture.md §12).
 *
 * The restaurant decides in its billing settings whether it charges GST and at what rate
 * (D-186) and whether it adds a service charge (D-187). A sitting's confirmed order lines
 * are billed together; the bill total is rounded to the rupee (D-188). Issuing a bill gives
 * it the outlet's next invoice number in a gapless series per financial year (D-015) and
 * freezes it: lines, amounts and the seller's details are copied into it.
 */

// ---------------------------------------------------------------- settings

export const GST_RATE_MAX_BPS = TAX_RATE_MAX_BPS;
export const SERVICE_CHARGE_MAX_BPS = 2000;
export const BILLING_RATE_STEP_BPS = TAX_RATE_STEP_BPS;
/** What a restaurant starts with: GST on at 5 % (restaurant service), no service charge. */
export const DEFAULT_GST_RATE_BPS = 500;
/** SAC (services accounting code) of restaurant service, printed on tax invoices. */
export const RESTAURANT_SERVICE_SAC = '996331';

const rate = (max: number, what: string) =>
  z
    .number(`Enter the ${what} rate`)
    .int(`Enter the ${what} rate`)
    .min(0, `The ${what} rate cannot be negative`)
    .max(max, `The ${what} rate must be at most ${max / 100} %`)
    .refine((v) => v % BILLING_RATE_STEP_BPS === 0, 'Use steps of 0.25 %');

export const updateBillingSettingsSchema = z
  .strictObject({
    /** The version read; null when the restaurant has never saved its settings. */
    version: z.number().int().min(1).nullable(),
    gstEnabled: z.boolean(),
    gstRateBps: rate(GST_RATE_MAX_BPS, 'GST'),
    serviceChargeEnabled: z.boolean(),
    serviceChargeBps: rate(SERVICE_CHARGE_MAX_BPS, 'service charge'),
    /** Where the code on bills pays to (D-248); left out keeps what is saved. */
    upiId: upiIdSchema.optional(),
    /** Null uses the restaurant's name. */
    upiPayeeName: upiPayeeNameSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.gstEnabled && v.gstRateBps === 0) {
      ctx.addIssue({ code: 'custom', path: ['gstRateBps'], message: 'Enter the GST rate' });
    }
    if (v.serviceChargeEnabled && v.serviceChargeBps === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['serviceChargeBps'],
        message: 'Enter the service charge rate',
      });
    }
  });
export type UpdateBillingSettingsInput = z.infer<typeof updateBillingSettingsSchema>;

export type BillingSettingsDto = {
  gstEnabled: boolean;
  gstRateBps: number;
  serviceChargeEnabled: boolean;
  serviceChargeBps: number;
  upiId: string | null;
  /** Null: the restaurant's name is used. */
  upiPayeeName: string | null;
  /** Null until the restaurant first saves its settings (the defaults apply). */
  version: number | null;
  updatedAt: number | null;
  updatedBy: { userId: string; displayName: string } | null;
};

export const DEFAULT_BILLING_SETTINGS: BillingSettingsDto = {
  gstEnabled: true,
  gstRateBps: DEFAULT_GST_RATE_BPS,
  serviceChargeEnabled: false,
  serviceChargeBps: 0,
  upiId: null,
  upiPayeeName: null,
  version: null,
  updatedAt: null,
  updatedBy: null,
};

/** The GST rate dishes are priced with: the restaurant's rate, or 0 when GST is off. */
export function effectiveGstRateBps(s: Pick<BillingSettingsDto, 'gstEnabled' | 'gstRateBps'>) {
  return s.gstEnabled ? s.gstRateBps : 0;
}

/** The service charge a new bill starts with: the restaurant's rate, or 0 when it is off. */
export function effectiveServiceChargeBps(
  s: Pick<BillingSettingsDto, 'serviceChargeEnabled' | 'serviceChargeBps'>,
) {
  return s.serviceChargeEnabled ? s.serviceChargeBps : 0;
}

/**
 * What guests are told under the menu about GST and service charge, e.g. "5 % GST is
 * added to your bill. A service charge of 10 % is added; it is voluntary, so ask staff
 * if you would like it taken off." Empty when neither is charged.
 */
export function chargesNote(
  menu: Pick<OutletMenuDto, 'pricesIncludeTax' | 'gstRateBps' | 'serviceChargeBps'>,
): string {
  const parts: string[] = [];
  if (menu.gstRateBps > 0) {
    parts.push(
      menu.pricesIncludeTax
        ? 'Prices include GST.'
        : `Prices do not include GST; ${bpsToPercent(menu.gstRateBps)} % GST is added to your bill.`,
    );
  }
  if (menu.serviceChargeBps > 0) {
    parts.push(
      `A service charge of ${bpsToPercent(menu.serviceChargeBps)} % is added to the bill. It is voluntary: ask staff if you would like it taken off.`,
    );
  }
  return parts.join(' ');
}

// ---------------------------------------------------------------- calculation

export const DISCOUNT_KINDS = ['percent', 'amount'] as const;
export type DiscountKind = (typeof DISCOUNT_KINDS)[number];
export type BillDiscount = { kind: 'percent'; bps: number } | { kind: 'amount'; minor: number };

export type BillLineAmount = { amountMinor: number; taxRateBps: number };

export type TaxBreakup = {
  rateBps: number;
  /** Value the tax is charged on: items less their share of the discount, plus service charge. */
  taxableMinor: number;
  cgstMinor: number;
  sgstMinor: number;
};

export type BillTotals = {
  /** The lines as ordered. */
  subtotalMinor: number;
  discountMinor: number;
  serviceChargeMinor: number;
  /** Subtotal − discount + service charge. */
  taxableMinor: number;
  cgstMinor: number;
  sgstMinor: number;
  taxMinor: number;
  /** Added to reach a whole rupee: −49 to +50 paise. */
  roundOffMinor: number;
  totalMinor: number;
  /** One row per GST rate, lowest first (rates of 0 included). */
  taxBreakup: TaxBreakup[];
};

/**
 * The bill for some order lines (pure; every amount in paise).
 *
 * 1. Lines are grouped by GST rate.
 * 2. The discount (a percentage of the subtotal, or an amount, never more than the
 *    subtotal) is spread over the groups in proportion to their value (`allocate`, so no
 *    paisa is lost).
 * 3. Service charge is a percentage of each group after its discount.
 * 4. GST is charged on each group's discounted value plus its service charge, as CGST and
 *    SGST of half the rate each, rounded separately (dine-in is always within one state).
 * 5. The total is rounded to the nearest rupee, half up (D-188); the difference is the
 *    round-off.
 */
export function computeBill(input: {
  lines: readonly BillLineAmount[];
  discount: BillDiscount | null;
  serviceChargeBps: number;
}): BillTotals {
  const byRate = new Map<number, number[]>();
  for (const line of input.lines) {
    byRate.set(line.taxRateBps, [...(byRate.get(line.taxRateBps) ?? []), line.amountMinor]);
  }
  const rates = [...byRate.keys()].sort((a, b) => a - b);
  const groups = rates.map((r) => sumMinor(byRate.get(r) ?? []));
  const subtotalMinor = sumMinor(groups);

  const wanted =
    input.discount === null
      ? 0
      : input.discount.kind === 'percent'
        ? percentOf(subtotalMinor, input.discount.bps)
        : input.discount.minor;
  const discountMinor = Math.min(Math.max(wanted, 0), subtotalMinor);
  const discounts =
    subtotalMinor > 0 && groups.length > 0 ? allocate(discountMinor, groups) : groups.map(() => 0);

  const taxBreakup: TaxBreakup[] = [];
  const charges: number[] = [];
  rates.forEach((rateBps, i) => {
    const net = (groups[i] ?? 0) - (discounts[i] ?? 0);
    const charge = percentOf(net, input.serviceChargeBps);
    charges.push(charge);
    const taxableMinor = net + charge;
    const half = fractionOf(taxableMinor, rateBps, 20_000);
    taxBreakup.push({ rateBps, taxableMinor, cgstMinor: half, sgstMinor: half });
  });

  const serviceChargeMinor = sumMinor(charges);
  const taxableMinor = sumMinor(taxBreakup.map((t) => t.taxableMinor));
  const cgstMinor = sumMinor(taxBreakup.map((t) => t.cgstMinor));
  const sgstMinor = sumMinor(taxBreakup.map((t) => t.sgstMinor));
  const taxMinor = cgstMinor + sgstMinor;
  const exact = taxableMinor + taxMinor;
  const totalMinor = roundToNearest(exact, 100);
  return {
    subtotalMinor,
    discountMinor,
    serviceChargeMinor,
    taxableMinor,
    cgstMinor,
    sgstMinor,
    taxMinor,
    roundOffMinor: totalMinor - exact,
    totalMinor,
    taxBreakup,
  };
}

/**
 * How an order line reads on a bill: `Paneer Tikka (Full) · Cheese dip, Mint chutney`.
 * A dish's only size, "Regular", is left out.
 */
export function billLineDescription(
  itemName: string,
  variantName: string,
  addonNames: readonly string[],
): string {
  const head = variantName === 'Regular' ? itemName : `${itemName} (${variantName})`;
  return addonNames.length > 0 ? `${head} · ${addonNames.join(', ')}` : head;
}

// ---------------------------------------------------------------- invoice numbers

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * The Indian financial year (1 April – 31 March, India time) a moment falls in:
 * `{ startYear: 2026, label: '2026-27', code: '2627' }`.
 */
export function financialYearOf(ms: number): { startYear: number; label: string; code: string } {
  const ist = new Date(ms + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const startYear = ist.getUTCMonth() >= 3 ? year : year - 1;
  const end = String((startYear + 1) % 100).padStart(2, '0');
  return {
    startYear,
    label: `${startYear}-${end}`,
    code: `${String(startYear % 100).padStart(2, '0')}${end}`,
  };
}

/** Invoice numbers are at most 16 characters (rule 46(b) of the CGST Rules). */
export const INVOICE_NUMBER_MAX_LENGTH = 16;
/** Room left for the number after the prefix and the slash: up to 9,999,999 a year. */
export const INVOICE_PREFIX_MAX_LENGTH = 8;

/**
 * The outlet's invoice prefix: its code without hyphens, at most 8 characters
 * (`BLR-01` → `BLR01`). Outlets of one restaurant must not share one (checked on issue).
 */
export function invoicePrefix(branchCode: string): string {
  return branchCode
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, INVOICE_PREFIX_MAX_LENGTH);
}

/**
 * `BLR01/123`: the outlet's prefix and the bill's place in the outlet's series for the
 * financial year (D-191). The year is printed beside it on the invoice; numbers start
 * again at 1 each year, which GST allows because they are unique within a year.
 */
export function invoiceNumber(prefix: string, sequence: number): string {
  return `${prefix}/${sequence}`;
}

// ---------------------------------------------------------------- requests

export const DISCOUNT_REASON_MAX_LENGTH = 200;

export const billDiscountSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('percent'),
    bps: z
      .number('Enter the discount')
      .int('Enter the discount')
      .min(1, 'Enter the discount')
      .max(10_000, 'A discount cannot be more than 100 %')
      .refine((v) => v % BILLING_RATE_STEP_BPS === 0, 'Use steps of 0.25 %'),
    reason: z
      .string('Give a reason')
      .trim()
      .min(3, 'Give a reason')
      .max(DISCOUNT_REASON_MAX_LENGTH, `Keep it under ${DISCOUNT_REASON_MAX_LENGTH} characters`),
  }),
  z.strictObject({
    kind: z.literal('amount'),
    minor: z.number('Enter the discount').int().min(1, 'Enter the discount'),
    reason: z
      .string('Give a reason')
      .trim()
      .min(3, 'Give a reason')
      .max(DISCOUNT_REASON_MAX_LENGTH, `Keep it under ${DISCOUNT_REASON_MAX_LENGTH} characters`),
  }),
]);
export type BillDiscountInput = z.infer<typeof billDiscountSchema>;

/**
 * Issues the bill for every confirmed line of a sitting not billed yet. The screen sends
 * what it showed; the server prices the bill again and refuses (409) when the lines or the
 * total are no longer what the screen showed, so nobody issues a bill they have not seen.
 */
export const issueBillSchema = z.strictObject({
  /** Null for none; needs `bill.discount`. */
  discount: billDiscountSchema.nullable(),
  /** True takes the service charge off this bill at the guest's request (D-187). */
  serviceChargeRemoved: z.boolean(),
  /** Whose bill it is, for their history and points (D-236). */
  customerId: z.uuid('Choose the customer again').nullable().default(null),
  /** A coupon, points, or both (D-238); never together with a staff discount. */
  couponCode: couponCodeSchema.nullable().default(null),
  redeemPoints: redeemPointsSchema.default(0),
  expectedLineCount: z.number().int().min(1),
  expectedTotalMinor: z.number().int().min(0),
});
export type IssueBillInput = z.infer<typeof issueBillSchema>;

// ---------------------------------------------------------------- DTOs

/**
 * `issued`: something is still due; `paid`: settled in full (Task 4.4); `cancelled`: credit
 * notes cover the whole bill and any money taken was refunded (Task 4.7).
 */
export const BILL_STATUSES = ['issued', 'paid', 'cancelled'] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];

export type BillLineDto = {
  orderItemId: string;
  orderNumber: number;
  /** "Paneer Tikka (Full) · Cheese dip". */
  description: string;
  quantity: number;
  unitPriceMinor: number;
  amountMinor: number;
  taxRateBps: number;
};

export type BillDiscountDto = (
  { kind: 'percent'; bps: number } | { kind: 'amount'; minor: number }
) & {
  reason: string;
  by: { userId: string; displayName: string } | null;
};

/** Who issues the invoice, as printed on it (copied when it is issued). */
export type BillSellerDto = {
  restaurantName: string;
  outletName: string;
  address: string;
  stateCode: string;
  gstin: string | null;
};

export type BillDto = {
  /** Null for the draft: what the sitting would be billed now, not stored. */
  id: string | null;
  status: BillStatus;
  branchId: string;
  diningSessionId: string;
  table: { id: string; code: string };
  lines: BillLineDto[];
  discount: BillDiscountDto | null;
  serviceCharge: { rateBps: number; removed: boolean };
  totals: BillTotals;
  /** A tax invoice when GST is charged and the outlet has a GSTIN; otherwise a bill. */
  documentKind: 'tax_invoice' | 'bill';
  /** Null for the draft. */
  invoice: {
    number: string;
    financialYear: string;
    issuedAt: number;
    issuedBy: { userId: string; displayName: string } | null;
  } | null;
  seller: BillSellerDto;
  /** Who it is for, as given with the order or chosen on the bill (D-247). */
  customer: TableCustomerDto | null;
  /** The UPI code for what is due; null when nothing is, or the outlet has it off (D-248). */
  upi: BillUpiDto | null;
  paidMinor: number;
  /** Credit notes against it (Task 4.7), and payments refunded. */
  creditedMinor: number;
  refundedMinor: number;
  /** What is still owed: total less credit notes, less what was kept of payments. */
  dueMinor: number;
  /** Payments taken for it, oldest first (none for the draft). */
  payments: PaymentDto[];
  creditNotes: CreditNoteDto[];
  refunds: RefundDto[];
  /** Online payments that came after it was paid, to refund (Task 4.5, D-195). */
  unappliedOnline: UnappliedOnlinePaymentDto[];
  /**
   * A guest started paying it online and has not finished (Task 4.5): staff cannot take
   * payment for it until then (ms), so it is not paid twice. Null when none was started;
   * a time already past no longer holds anything.
   */
  onlinePaymentUntil: number | null;
};

/** Everything about billing one sitting. */
export type SessionBillingDto = {
  diningSessionId: string;
  table: { id: string; code: string };
  sessionStatus: 'open' | 'closed';
  /**
   * The lines not billed yet, priced with the restaurant's service charge and no discount
   * (the screen applies a discount with `computeBill` to show it); null when all are billed.
   */
  draft: BillDto | null;
  /** The service charge rate a bill would get now (0 when it is off). */
  serviceChargeBps: number;
  /** Orders still waiting for staff: the bill cannot be issued until they are decided. */
  waitingOrders: number[];
  /** Bills already issued for this sitting, oldest first. */
  bills: BillDto[];
  /**
   * Customers, points and coupons (Phase 6); null when the plan does not include them.
   * `guests`: customers who verified their number at this table, to pick from.
   */
  offers: { guests: BillCustomerDto[]; bills: BillOfferDto[] } | null;
};

/** One row of an outlet's billing screen. */
export type BillingTableDto = {
  diningSessionId: string;
  table: { id: string; code: string };
  sessionStatus: 'open' | 'closed';
  openedAt: number;
  /** Confirmed, not yet billed (items before GST, discount and service charge). */
  unbilledMinor: number;
  waitingOrders: number;
  /** Issued and not fully paid. */
  dueMinor: number;
};

export type BranchBillingDto = {
  tables: BillingTableDto[];
  /** Invoices issued in the outlet today (India time), newest first. */
  issuedToday: BillDto[];
  /** Payments taken in the outlet today (India time), by method. */
  takenToday: PaymentsTakenDto;
};

/** One amount row of a printed bill or receipt (Task 4.8). */
export type ReceiptRow = { label: string; amountMinor: number; total?: boolean };

/**
 * The amount rows of a printed bill, in order: items, discount, service charge, CGST and
 * SGST per rate, round off, total; then, when there were any, credit notes, what was paid
 * (less refunds) and what is still due. Rows of zero are left out, except the total.
 */
export function receiptRows(
  bill: Pick<
    BillDto,
    | 'totals'
    | 'discount'
    | 'serviceCharge'
    | 'paidMinor'
    | 'refundedMinor'
    | 'creditedMinor'
    | 'dueMinor'
  >,
): ReceiptRow[] {
  const t = bill.totals;
  const rows: ReceiptRow[] = [{ label: 'Items', amountMinor: t.subtotalMinor }];
  if (t.discountMinor > 0) {
    const pct = bill.discount?.kind === 'percent' ? ` ${bpsToPercent(bill.discount.bps)} %` : '';
    rows.push({ label: `Discount${pct}`, amountMinor: -t.discountMinor });
  }
  if (t.serviceChargeMinor > 0) {
    rows.push({
      label: `Service charge ${bpsToPercent(bill.serviceCharge.rateBps)} %`,
      amountMinor: t.serviceChargeMinor,
    });
  }
  for (const g of t.taxBreakup) {
    if (g.rateBps === 0) continue;
    // Rates are in steps of 0.25 %: half of one is exact in binary.
    const half = String(g.rateBps / 200);
    rows.push({ label: `CGST ${half} %`, amountMinor: g.cgstMinor });
    rows.push({ label: `SGST ${half} %`, amountMinor: g.sgstMinor });
  }
  if (t.roundOffMinor !== 0) rows.push({ label: 'Round off', amountMinor: t.roundOffMinor });
  rows.push({ label: 'Total', amountMinor: t.totalMinor, total: true });
  if (bill.creditedMinor > 0) {
    rows.push({ label: 'Credit notes', amountMinor: -bill.creditedMinor });
  }
  const kept = bill.paidMinor - bill.refundedMinor;
  if (kept > 0) rows.push({ label: 'Paid', amountMinor: kept });
  if (kept > 0 || bill.creditedMinor > 0) {
    rows.push({ label: 'Due', amountMinor: bill.dueMinor, total: true });
  }
  return rows;
}

// ---------------------------------------------------------------- previous bills

export const BILL_HISTORY_PAGE = 50;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date');

/** Finding an outlet's earlier bills (D-247); days are India time, both included. */
export const billHistoryQuerySchema = z.strictObject({
  from: day.optional(),
  to: day.optional(),
  /** An invoice number, a table, a customer's name or their whole mobile number. */
  search: z
    .string()
    .trim()
    .max(60)
    .transform((v) => (v === '' ? undefined : v))
    .optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
export type BillHistoryQuery = z.infer<typeof billHistoryQuerySchema>;

export type BillHistoryRowDto = {
  id: string;
  diningSessionId: string;
  number: string;
  financialYear: string;
  issuedAt: number;
  tableCode: string;
  customer: TableCustomerDto | null;
  totalMinor: number;
  paidMinor: number;
  creditedMinor: number;
  refundedMinor: number;
  dueMinor: number;
  status: BillStatus;
};
export type BillHistoryDto = { bills: BillHistoryRowDto[]; hasMore: boolean };
