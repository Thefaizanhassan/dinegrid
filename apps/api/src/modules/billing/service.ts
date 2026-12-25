import {
  BILL_HISTORY_PAGE,
  billDueMinor,
  billLineDescription,
  computeBill,
  dayStartIst,
  DEFAULT_BILLING_SETTINGS,
  effectiveServiceChargeBps,
  financialYearOf,
  IDEMPOTENCY_KEY_PATTERN,
  IDEMPOTENCY_KEY_TTL_MS,
  invoiceNumber,
  invoicePrefix,
  maskUpiId,
  normalizeIndianMobile,
  upiPaymentUri,
  type BillHistoryDto,
  type BillHistoryQuery,
  type BillDiscount,
  type BillDto,
  type BillingSettingsDto,
  type BillingTableDto,
  type BillLineDto,
  type BillSellerDto,
  type BranchBillingDto,
  type CreditNoteDto,
  type IssueBillInput,
  type OfferInput,
  type OfferQuoteDto,
  type PaymentDto,
  type PaymentsTakenDto,
  type RefundDto,
  type SessionBillingDto,
  type UpdateBillingSettingsInput,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { Branch } from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { sha256Hex } from '../../lib/crypto';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { authorize, can } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import * as branchRepo from '../branches/repo';
import { getBranch } from '../branches/service';
import * as customerRepo from '../customers/repo';
import * as diningRepo from '../dining/repo';
import * as orderRepo from '../orders/repo';
import { toTableCustomer } from '../orders/service';
import * as profileRepo from '../profile/repo';
import * as realtime from '../realtime/repo';
import * as refundRepo from '../refunds/repo';
import * as loyalty from '../loyalty/service';
import { requireUsable } from '../subscriptions/service';
import * as repo from './repo';

/**
 * Billing (Tasks 4.2 and 4.3, architecture.md §12).
 *
 * - The restaurant's GST and service charge settings: read by every member (prices and
 *   bills depend on them), changed with `billing.settings.manage` by members who cover
 *   every outlet.
 * - A sitting's bill: its confirmed lines not billed yet, priced by `computeBill`. A bill
 *   exists only once issued; the screen shows a draft until then. Issuing takes the
 *   outlet's next invoice number for the financial year in the same batch that stores the
 *   bill, so numbers are gapless and never used twice, and a line can be billed only once.
 */

// ---------------------------------------------------------------- settings

export async function billingSettingsOf(tdb: TenantDb): Promise<BillingSettingsDto> {
  const row = await repo.findSettings(tdb);
  if (!row) return DEFAULT_BILLING_SETTINGS;
  const s = row.settings;
  return {
    gstEnabled: s.gstEnabled,
    gstRateBps: s.gstRateBps,
    serviceChargeEnabled: s.serviceChargeEnabled,
    serviceChargeBps: s.serviceChargeBps,
    upiId: s.upiId,
    upiPayeeName: s.upiPayeeName,
    version: s.version,
    updatedAt: s.updatedAt,
    updatedBy: { userId: s.updatedByUserId, displayName: row.updatedByName },
  };
}

/**
 * Saves the settings. The version read must still be current (409 otherwise); saving what
 * is already in force changes nothing. Dishes are priced at the new GST rate from the
 * next order on; orders already placed keep the rate they were placed at.
 */
export async function updateBillingSettings(
  tdb: TenantDb,
  ctx: TenantContext,
  input: UpdateBillingSettingsInput,
  now: number,
  actor: AuditActor,
): Promise<BillingSettingsDto> {
  authorize(ctx, 'billing.settings.manage');
  // Settings apply to every outlet, so only members who cover every outlet change them.
  if (!ctx.membership.allBranches) throw errors.forbidden();
  const userId = actor.userId;
  if (!userId) throw errors.forbidden();
  await requireUsable(tdb, now);

  const current = await billingSettingsOf(tdb);
  if (current.version !== input.version) throw staleSettings();
  const next = {
    gstEnabled: input.gstEnabled,
    // A rate that is off is kept as 0, so turning it on asks for a rate again.
    gstRateBps: input.gstEnabled ? input.gstRateBps : 0,
    serviceChargeEnabled: input.serviceChargeEnabled,
    serviceChargeBps: input.serviceChargeEnabled ? input.serviceChargeBps : 0,
    upiId: input.upiId === undefined ? current.upiId : input.upiId,
    upiPayeeName: input.upiPayeeName === undefined ? current.upiPayeeName : input.upiPayeeName,
  };
  const changes = Object.fromEntries(
    (Object.keys(next) as (keyof typeof next)[])
      .filter((k) => current[k] !== next[k])
      .map((k) => [k, { from: logged(k, current[k]), to: logged(k, next[k]) }]),
  );
  if (Object.keys(changes).length === 0 && current.version !== null) return current;

  try {
    await runBatch(tdb.db, [
      batchAssertion(
        tdb.db,
        'billing_settings_version',
        repo.settingsAtVersionSql(tdb, input.version),
      ),
      repo.saveSettings(tdb, { ...next, updatedAt: now, updatedByUserId: userId }),
      auditEntry(
        tdb.db,
        actor,
        {
          tenantId: tdb.tenantId,
          action: 'billing.settings_updated',
          entityType: 'tenant',
          entityId: tdb.tenantId,
          data: { changes },
        },
        now,
      ),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw staleSettings();
    throw error;
  }
  return billingSettingsOf(tdb);
}

/** The activity log never holds the whole UPI ID. */
const logged = (key: string, value: string | number | boolean | null) =>
  key === 'upiId' && typeof value === 'string' ? maskUpiId(value) : value;

const staleSettings = () =>
  errors.conflict('Someone else changed the billing settings. Check them and save again.');

// ---------------------------------------------------------------- reading bills

/** A sitting in the caller's outlets that they may bill (404 outside them, D-055). */
async function billableSession(tdb: TenantDb, ctx: TenantContext, id: string) {
  const row = isUuid(id) ? await diningRepo.findSession(tdb, id) : undefined;
  if (!row || !can(ctx, 'branch.view', { branchId: row.s.branchId })) {
    throw errors.notFound('Dining session');
  }
  if (!can(ctx, 'bill.manage', { branchId: row.s.branchId })) throw errors.forbidden();
  return row;
}

type BillRow = repo.BillRow;
type BillLineRow = Awaited<ReturnType<typeof repo.linesOfBills>>[number];
type PaymentRow = Awaited<ReturnType<typeof repo.paymentsOfBills>>[number];
type CreditNoteRow = Awaited<ReturnType<typeof refundRepo.creditNotesOfBills>>[number];
type RefundRow = Awaited<ReturnType<typeof refundRepo.refundsOfBills>>[number];
type UnappliedRow = Awaited<ReturnType<typeof refundRepo.unappliedOfBills>>[number];

function toPaymentDto(
  { payment: p, receivedByName }: PaymentRow,
  refunds: RefundRow[],
): PaymentDto {
  return {
    id: p.id,
    method: p.method,
    amountMinor: p.amountMinor,
    refundedMinor: refunds
      .filter((r) => r.refund.paymentId === p.id && r.refund.status !== 'failed')
      .reduce((sum, r) => sum + r.refund.amountMinor, 0),
    tenderedMinor: p.tenderedMinor,
    changeMinor: p.changeMinor,
    reference: p.reference,
    payerLabel: p.payerLabel,
    receivedAt: p.receivedAt,
    receivedBy:
      p.receivedByUserId === null
        ? null
        : { userId: p.receivedByUserId, displayName: receivedByName ?? 'Former member' },
  };
}

function toCreditNoteDto({ note: n, issuedByName }: CreditNoteRow): CreditNoteDto {
  return {
    id: n.id,
    number: n.number,
    financialYear: n.financialYear,
    amountMinor: n.amountMinor,
    taxableMinor: n.taxableMinor,
    cgstMinor: n.cgstMinor,
    sgstMinor: n.sgstMinor,
    reason: n.reason,
    issuedAt: n.issuedAt,
    issuedBy: { userId: n.issuedByUserId, displayName: issuedByName ?? 'Former member' },
  };
}

function toRefundDto({ refund: r, createdByName, creditNoteNumber }: RefundRow): RefundDto {
  return {
    id: r.id,
    paymentId: r.paymentId,
    method: r.method,
    amountMinor: r.amountMinor,
    status: r.status,
    reference: r.reference,
    reason: r.reason,
    creditNoteNumber,
    createdAt: r.createdAt,
    createdBy: { userId: r.createdByUserId, displayName: createdByName ?? 'Former member' },
  };
}

function toLineDto(l: BillLineRow): BillLineDto {
  return {
    orderItemId: l.orderItemId,
    orderNumber: l.orderNumber,
    description: l.description,
    quantity: l.quantity,
    unitPriceMinor: l.unitPriceMinor,
    amountMinor: l.amountMinor,
    taxRateBps: l.taxRateBps,
  };
}

function toBillDto(
  row: BillRow,
  lines: BillLineRow[],
  paid: PaymentRow[],
  money: { notes: CreditNoteRow[]; refunds: RefundRow[]; unapplied: UnappliedRow[] },
  holdUntil: number | null,
  payee: { upiId: string; name: string } | null,
): BillDto {
  const b = row.bill;
  const dueMinor = billDueMinor(b);
  const discountBy =
    b.discountByUserId === null
      ? null
      : { userId: b.discountByUserId, displayName: row.discountByName ?? 'Former member' };
  return {
    id: b.id,
    status: b.status,
    branchId: b.branchId,
    diningSessionId: b.diningSessionId,
    table: { id: b.tableId, code: b.tableCode },
    lines: lines.map(toLineDto),
    discount:
      b.discountKind === null || b.discountReason === null
        ? null
        : b.discountKind === 'percent'
          ? {
              kind: 'percent',
              bps: b.discountBps ?? 0,
              reason: b.discountReason,
              by: discountBy,
            }
          : { kind: 'amount', minor: b.discountMinor, reason: b.discountReason, by: discountBy },
    serviceCharge: { rateBps: b.serviceChargeBps, removed: b.serviceChargeRemoved },
    totals: {
      subtotalMinor: b.subtotalMinor,
      discountMinor: b.discountMinor,
      serviceChargeMinor: b.serviceChargeMinor,
      taxableMinor: b.taxableMinor,
      cgstMinor: b.cgstMinor,
      sgstMinor: b.sgstMinor,
      taxMinor: b.taxMinor,
      roundOffMinor: b.roundOffMinor,
      totalMinor: b.totalMinor,
      taxBreakup: b.taxBreakup,
    },
    documentKind: b.documentKind,
    invoice: {
      number: b.invoiceNumber,
      financialYear: b.financialYear,
      issuedAt: b.issuedAt,
      issuedBy: { userId: b.issuedByUserId, displayName: row.issuedByName ?? 'Former member' },
    },
    seller: b.seller,
    customer: toTableCustomer(b.customerName, b.customerPhone),
    upi:
      payee && b.status === 'issued' && dueMinor > 0
        ? {
            upiId: payee.upiId,
            payeeName: payee.name,
            amountMinor: dueMinor,
            uri: upiPaymentUri({
              upiId: payee.upiId,
              payeeName: payee.name,
              amountMinor: dueMinor,
              reference: b.id.replaceAll('-', ''),
              note: `Bill ${b.invoiceNumber.replace('/', '-')}`,
            }),
          }
        : null,
    paidMinor: b.paidMinor,
    creditedMinor: b.creditedMinor,
    refundedMinor: b.refundedMinor,
    dueMinor,
    payments: paid.map((p) => toPaymentDto(p, money.refunds)),
    creditNotes: money.notes.map(toCreditNoteDto),
    refunds: money.refunds.map(toRefundDto),
    unappliedOnline: money.unapplied.map((o) => {
      const refund = money.refunds
        .filter((r) => r.refund.gatewayOrderId === o.id)
        .sort(
          (x, y) => Number(x.refund.status === 'failed') - Number(y.refund.status === 'failed'),
        )[0];
      return {
        id: o.id,
        amountMinor: o.amountMinor,
        providerPaymentId: o.providerPaymentId,
        receivedAt: o.updatedAt,
        refund: refund ? toRefundDto(refund) : null,
      };
    }),
    onlinePaymentUntil: holdUntil,
  };
}

/** A sitting's bills, oldest first, as staff see them. */
export async function sessionBillDtos(tdb: TenantDb, diningSessionId: string) {
  return toBillDtos(tdb, await repo.sessionBills(tdb, diningSessionId));
}

/**
 * Where the UPI code on each outlet's bills pays to (D-248): nowhere without the
 * restaurant's UPI ID, or while the outlet has the code switched off.
 */
async function upiPayees(tdb: TenantDb, branchIds: string[]) {
  const payees = new Map<string, { upiId: string; name: string }>();
  const settings = branchIds.length > 0 ? await billingSettingsOf(tdb) : null;
  const upiId = settings?.upiId;
  if (!upiId) return payees;
  const [profile, outlets] = await Promise.all([
    profileRepo.findProfile(tdb),
    Promise.all(branchIds.map((id) => branchRepo.findSettings(tdb, id))),
  ]);
  const name = settings.upiPayeeName ?? profile?.tenant.name ?? '';
  branchIds.forEach((id, i) => {
    if (outlets[i]?.settings.upiQrOnBills ?? true) payees.set(id, { upiId, name });
  });
  return payees;
}

async function toBillDtos(tdb: TenantDb, rows: BillRow[]): Promise<BillDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.bill.id);
  const unpaidIn = [
    ...new Set(rows.filter((r) => r.bill.status === 'issued').map((r) => r.bill.branchId)),
  ];
  const [lines, paid, holds, notes, refunds, unapplied, payees] = await Promise.all([
    repo.linesOfBills(tdb, ids),
    repo.paymentsOfBills(tdb, ids),
    repo.onlineHolds(tdb, ids),
    refundRepo.creditNotesOfBills(tdb, ids),
    refundRepo.refundsOfBills(tdb, ids),
    refundRepo.unappliedOfBills(tdb, ids),
    upiPayees(tdb, unpaidIn),
  ]);
  return rows.map((r) =>
    toBillDto(
      r,
      lines.filter((l) => l.billId === r.bill.id),
      paid.filter((p) => p.payment.billId === r.bill.id),
      {
        notes: notes.filter((n) => n.note.billId === r.bill.id),
        refunds: refunds.filter((x) => x.refund.billId === r.bill.id),
        unapplied: unapplied.filter((o) => o.billId === r.bill.id),
      },
      r.bill.status === 'issued'
        ? (holds.find((h) => h.billId === r.bill.id)?.holdUntil ?? null)
        : null,
      payees.get(r.bill.branchId) ?? null,
    ),
  );
}

function sellerOf(
  branch: Branch,
  profile: Awaited<ReturnType<typeof profileRepo.findProfile>>,
): BillSellerDto {
  return {
    restaurantName: profile?.profile?.legalName ?? profile?.tenant.name ?? '',
    outletName: branch.name,
    address: [branch.addressLine1, branch.addressLine2, `${branch.city} ${branch.postalCode}`]
      .filter((part): part is string => typeof part === 'string' && part.length > 0)
      .join(', '),
    stateCode: branch.stateCode,
    gstin: branch.gstin,
  };
}

/**
 * Who a bill is for (D-247): the customer chosen on it, else the one staff typed with an
 * order, else the name of the guest whose phone ordered first.
 */
async function customerFor(
  tdb: TenantDb,
  session: diningRepo.SessionRow,
  customerId: string | null,
): Promise<{ name: string | null; phone: string | null }> {
  const typed = { name: session.s.customerName, phone: session.s.customerPhone };
  const chosen = customerId === null ? undefined : await customerRepo.findCustomer(tdb, customerId);
  if (chosen) {
    return {
      name: chosen.name ?? (chosen.phone === typed.phone ? typed.name : null),
      phone: chosen.phone,
    };
  }
  if (typed.name !== null || typed.phone !== null) return typed;
  return { name: await repo.firstGuestName(tdb, session.s.id), phone: null };
}

/** What a sitting would be billed now: its unbilled lines, priced. */
async function draftOf(
  tdb: TenantDb,
  session: diningRepo.SessionRow,
  discount: BillDiscount | null,
  serviceChargeBps: number,
) {
  const rows = await repo.unbilledLines(tdb, session.s.id);
  const addons = await repo.addonNamesOf(
    tdb,
    rows.map((r) => r.line.id),
  );
  const lines: BillLineDto[] = rows.map(({ line, orderNumber }) => ({
    orderItemId: line.id,
    orderNumber,
    description: billLineDescription(
      line.itemName,
      line.variantName,
      addons.filter((a) => a.orderItemId === line.id).map((a) => a.name),
    ),
    quantity: line.quantity,
    unitPriceMinor: line.unitPriceMinor,
    amountMinor: line.subtotalMinor,
    taxRateBps: line.taxRateBps,
  }));
  const totals = computeBill({ lines, discount, serviceChargeBps });
  return { lines, totals };
}

export async function sessionBilling(
  tdb: TenantDb,
  ctx: TenantContext,
  diningSessionId: string,
  now: number,
): Promise<SessionBillingDto> {
  const session = await billableSession(tdb, ctx, diningSessionId);
  const [settings, waitingOrders, billRows, branch, profile, customer] = await Promise.all([
    billingSettingsOf(tdb),
    repo.waitingOrderNumbers(tdb, session.s.id),
    repo.sessionBills(tdb, session.s.id),
    getBranch(tdb, session.s.branchId),
    profileRepo.findProfile(tdb),
    customerFor(tdb, session, null),
  ]);
  const serviceChargeBps = effectiveServiceChargeBps(settings);
  const { lines, totals } = await draftOf(tdb, session, null, serviceChargeBps);
  const table = { id: session.s.tableId, code: session.tableCode };
  return {
    diningSessionId: session.s.id,
    table,
    sessionStatus: session.s.status,
    serviceChargeBps,
    draft:
      lines.length === 0
        ? null
        : {
            id: null,
            status: 'issued',
            branchId: session.s.branchId,
            diningSessionId: session.s.id,
            table,
            lines,
            discount: null,
            serviceCharge: { rateBps: serviceChargeBps, removed: false },
            totals,
            documentKind: totals.taxMinor > 0 && branch.gstin ? 'tax_invoice' : 'bill',
            invoice: null,
            seller: sellerOf(branch, profile),
            customer: toTableCustomer(customer.name, customer.phone),
            upi: null,
            paidMinor: 0,
            creditedMinor: 0,
            refundedMinor: 0,
            dueMinor: totals.totalMinor,
            payments: [],
            creditNotes: [],
            refunds: [],
            unappliedOnline: [],
            onlinePaymentUntil: null,
          },
    waitingOrders,
    bills: await toBillDtos(tdb, billRows),
    offers: await loyalty.sessionOffers(
      tdb,
      session.s.id,
      billRows.map((r) => r.bill.id),
      now,
    ),
  };
}

/** What a customer's coupon and points would take off the bill being prepared (D-238). */
export async function quoteBillOffer(
  tdb: TenantDb,
  ctx: TenantContext,
  diningSessionId: string,
  input: OfferInput,
  now: number,
): Promise<OfferQuoteDto> {
  const session = await billableSession(tdb, ctx, diningSessionId);
  const { totals } = await draftOf(tdb, session, null, 0);
  const offer = await loyalty.quoteOffer(tdb, session.s.branchId, totals.subtotalMinor, input, now);
  if (!offer) throw errors.badRequest('Choose a customer or enter a coupon');
  return offer.quote;
}

export async function getBill(tdb: TenantDb, ctx: TenantContext, id: string): Promise<BillDto> {
  const row = isUuid(id) ? await repo.findBill(tdb, id) : undefined;
  if (!row || !can(ctx, 'branch.view', { branchId: row.bill.branchId })) {
    throw errors.notFound('Bill');
  }
  if (
    !can(ctx, 'bill.manage', { branchId: row.bill.branchId }) &&
    !can(ctx, 'report.financial.view', { branchId: row.bill.branchId })
  ) {
    throw errors.forbidden();
  }
  const [bill] = await toBillDtos(tdb, [row]);
  if (!bill) throw errors.notFound('Bill');
  return bill;
}

/** The outlet's billing screen: sittings to bill or collect from, and today's invoices. */
export async function branchBilling(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  now: number,
): Promise<BranchBillingDto> {
  if (!isUuid(branchId) || !can(ctx, 'branch.view', { branchId })) {
    throw errors.notFound('Branch');
  }
  if (!can(ctx, 'bill.manage', { branchId })) throw errors.forbidden();
  await getBranch(tdb, branchId);
  const since = dayStartIst(now);
  const [sessions, today, taken] = await Promise.all([
    repo.billingSessions(tdb, branchId),
    repo.branchBillsSince(tdb, branchId, since),
    repo.paymentsTakenSince(tdb, branchId, since),
  ]);
  const takenToday: PaymentsTakenDto = { cash: 0, card: 0, upi: 0, online: 0 };
  for (const t of taken) takenToday[t.method] = Number(t.amountMinor);
  const tables: BillingTableDto[] = sessions.map((s) => ({
    diningSessionId: s.id,
    table: { id: s.tableId, code: s.tableCode },
    sessionStatus: s.status,
    openedAt: s.openedAt,
    unbilledMinor: Number(s.unbilledMinor),
    waitingOrders: Number(s.waitingOrders),
    dueMinor: Number(s.dueMinor),
  }));
  return { tables, issuedToday: await toBillDtos(tdb, today), takenToday };
}

/** An outlet's earlier bills, by day, number, table or customer (D-247). */
export async function billHistory(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  query: BillHistoryQuery,
): Promise<BillHistoryDto> {
  if (!isUuid(branchId) || !can(ctx, 'branch.view', { branchId })) {
    throw errors.notFound('Branch');
  }
  if (!can(ctx, 'bill.manage', { branchId }) && !can(ctx, 'report.financial.view', { branchId })) {
    throw errors.forbidden();
  }
  await getBranch(tdb, branchId);
  const start = (day: string | undefined) =>
    day === undefined ? null : Date.parse(`${day}T00:00:00+05:30`);
  const from = start(query.from);
  const to = start(query.to);
  if (Number.isNaN(from) || Number.isNaN(to)) throw errors.badRequest('Choose a date');
  const rows = await repo.billHistory(
    tdb,
    branchId,
    {
      from,
      until: to === null ? null : to + 86_400_000,
      search: query.search ?? null,
      phone: query.search ? normalizeIndianMobile(query.search) : null,
    },
    { limit: BILL_HISTORY_PAGE + 1, offset: query.offset },
  );
  return {
    bills: rows.slice(0, BILL_HISTORY_PAGE).map((b) => ({
      id: b.id,
      diningSessionId: b.diningSessionId,
      number: b.invoiceNumber,
      financialYear: b.financialYear,
      issuedAt: b.issuedAt,
      tableCode: b.tableCode,
      customer: toTableCustomer(b.customerName, b.customerPhone),
      totalMinor: b.totalMinor,
      paidMinor: b.paidMinor,
      creditedMinor: b.creditedMinor,
      refundedMinor: b.refundedMinor,
      dueMinor: billDueMinor(b),
      status: b.status,
    })),
    hasMore: rows.length > BILL_HISTORY_PAGE,
  };
}

// ---------------------------------------------------------------- issuing

/** Tries when another bill of the outlet takes the next number at the same moment. */
const ISSUE_ATTEMPTS = 3;

/**
 * Issues the bill for a sitting's unbilled lines. Needs an `Idempotency-Key`: sending the
 * same request again returns the same bill. Refused (409) while an order waits for staff,
 * when nothing is left to bill, or when the lines or total differ from what the screen
 * showed. A discount needs `bill.discount`.
 */
export async function issueBill(
  tdb: TenantDb,
  ctx: TenantContext,
  diningSessionId: string,
  idempotencyKey: string | undefined,
  input: IssueBillInput,
  now: number,
  actor: AuditActor,
): Promise<{ bill: BillDto; replayed: boolean }> {
  if (idempotencyKey === undefined || !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
    throw errors.badRequest('Send an Idempotency-Key header (16–64 letters, digits, - or _)');
  }
  const userId = actor.userId;
  if (!userId) throw errors.forbidden();
  const session = await billableSession(tdb, ctx, diningSessionId);
  if (input.discount !== null && !can(ctx, 'bill.discount', { branchId: session.s.branchId })) {
    throw errors.forbidden();
  }
  if (input.discount !== null && (input.couponCode !== null || input.redeemPoints > 0)) {
    throw errors.badRequest('Give a discount, or use a coupon and points: not both on one bill');
  }
  const scope = `bill:${userId}`;
  const requestHash = await sha256Hex(JSON.stringify({ diningSessionId, ...input }));
  const replay = async () => {
    const kept = await orderRepo.findKey(tdb, scope, idempotencyKey);
    if (!kept || kept.expiresAt <= now) return null;
    if (kept.requestHash !== requestHash) {
      throw errors.conflict('This Idempotency-Key was already used for a different bill');
    }
    return { bill: await getBill(tdb, ctx, kept.resultId), replayed: true };
  };
  const earlier = await replay();
  if (earlier) return earlier;

  const waiting = await repo.waitingOrderNumbers(tdb, session.s.id);
  const first = waiting[0];
  if (first !== undefined) {
    throw errors.conflict(
      waiting.length === 1
        ? `Order #${first} is waiting for staff. Confirm or reject it first.`
        : `${waiting.length} orders are waiting for staff. Confirm or reject them first.`,
    );
  }

  const [settings, branch, branches, profile] = await Promise.all([
    billingSettingsOf(tdb),
    getBranch(tdb, session.s.branchId),
    branchRepo.listBranches(tdb, 'all'),
    profileRepo.findProfile(tdb),
  ]);
  const prefix = invoicePrefix(branch.code);
  const sharing = branches.find((b) => b.id !== branch.id && invoicePrefix(b.code) === prefix);
  if (sharing) {
    throw errors.conflict(
      `Outlets ${branch.code} and ${sharing.code} would print the same invoice numbers (${prefix}/…). Change one outlet's code first.`,
    );
  }

  // A coupon and points come off as one amount, worked out from the database (D-238).
  const { totals: before } = await draftOf(tdb, session, null, 0);
  const quote = () => loyalty.quoteOffer(tdb, session.s.branchId, before.subtotalMinor, input, now);
  const offer = await quote();
  const given: IssueBillInput['discount'] =
    offer && offer.quote.discountMinor > 0
      ? { kind: 'amount', minor: offer.quote.discountMinor, reason: loyalty.offerReason(offer) }
      : input.discount;
  const discount: BillDiscount | null =
    given === null
      ? null
      : given.kind === 'percent'
        ? { kind: 'percent', bps: given.bps }
        : { kind: 'amount', minor: given.minor };
  const serviceChargeBps = effectiveServiceChargeBps(settings);
  const { lines, totals } = await draftOf(
    tdb,
    session,
    discount,
    input.serviceChargeRemoved ? 0 : serviceChargeBps,
  );
  if (lines.length === 0) throw errors.conflict('Every order of this table is already billed');
  if (lines.length !== input.expectedLineCount || totals.totalMinor !== input.expectedTotalMinor) {
    throw changed();
  }
  if (given?.kind === 'amount' && given.minor > totals.subtotalMinor) {
    throw errors.badRequest('The discount is more than the bill');
  }

  const fy = financialYearOf(now).label;
  const billId = newId();
  const customer = await customerFor(tdb, session, input.customerId);
  const documentKind = totals.taxMinor > 0 && branch.gstin ? 'tax_invoice' : 'bill';

  for (let attempt = 1; ; attempt++) {
    const last = await repo.lastInvoiceNumber(tdb, branch.id, fy);
    const sequence = last + 1;
    const number = invoiceNumber(prefix, sequence);
    try {
      await runBatch(tdb.db, [
        batchAssertion(
          tdb.db,
          'bill_lines_as_read',
          repo.unbilledAsReadSql(tdb, session.s.id, lines.length),
        ),
        batchAssertion(tdb.db, 'invoice_series_at', repo.seriesAtSql(tdb, branch.id, fy, last)),
        ...(offer ? loyalty.offerGuards(tdb, offer) : []),
        orderRepo.dropExpiredKey(tdb, scope, idempotencyKey, now),
        orderRepo.insertKey(tdb, {
          scope,
          key: idempotencyKey,
          requestHash,
          resultId: billId,
          createdAt: now,
          expiresAt: now + IDEMPOTENCY_KEY_TTL_MS,
        }),
        repo.advanceSeries(tdb, branch.id, fy, sequence),
        repo.insertBill(tdb, {
          id: billId,
          branchId: branch.id,
          tableId: session.s.tableId,
          diningSessionId: session.s.id,
          tableCode: session.tableCode,
          customerName: customer.name,
          customerPhone: customer.phone,
          status: totals.totalMinor === 0 ? 'paid' : 'issued',
          documentKind,
          financialYear: fy,
          invoiceSequence: sequence,
          invoiceNumber: number,
          discountKind: given?.kind ?? null,
          discountBps: given?.kind === 'percent' ? given.bps : null,
          discountReason: given?.reason ?? null,
          discountByUserId: given ? userId : null,
          // The rate the restaurant charges, kept even when taken off this bill.
          serviceChargeBps,
          serviceChargeRemoved: input.serviceChargeRemoved && serviceChargeBps > 0,
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          serviceChargeMinor: totals.serviceChargeMinor,
          taxableMinor: totals.taxableMinor,
          cgstMinor: totals.cgstMinor,
          sgstMinor: totals.sgstMinor,
          taxMinor: totals.taxMinor,
          roundOffMinor: totals.roundOffMinor,
          totalMinor: totals.totalMinor,
          paidMinor: 0,
          taxBreakup: totals.taxBreakup,
          seller: sellerOf(branch, profile),
          issuedAt: now,
          issuedByUserId: userId,
          updatedAt: now,
        }),
        repo.insertBillLines(
          tdb,
          lines.map((l, i) => ({
            id: newId(),
            billId,
            orderItemId: l.orderItemId,
            orderNumber: l.orderNumber,
            lineNumber: i + 1,
            description: l.description,
            quantity: l.quantity,
            unitPriceMinor: l.unitPriceMinor,
            amountMinor: l.amountMinor,
            taxRateBps: l.taxRateBps,
          })),
        ),
        ...(offer ? loyalty.offerRows(tdb, offer, billId, userId, now) : []),
        auditEntry(
          tdb.db,
          actor,
          {
            tenantId: tdb.tenantId,
            action: 'bill.issued',
            entityType: 'bill',
            entityId: billId,
            data: {
              invoiceNumber: number,
              financialYear: fy,
              tableCode: session.tableCode,
              totalMinor: totals.totalMinor,
              discountMinor: totals.discountMinor,
              ...(given ? { discountReason: given.reason } : {}),
              serviceChargeRemoved: input.serviceChargeRemoved && serviceChargeBps > 0,
            },
          },
          now,
        ),
        realtime.outboxEvent(
          tdb,
          {
            branchId: branch.id,
            diningSessionId: session.s.id,
            type: 'table.updated',
            entity: { type: 'table', id: session.s.tableId },
            data: { tableCode: session.tableCode, invoiceNumber: number },
          },
          now,
        ),
      ]);
      break;
    } catch (error) {
      if (isUniqueViolation(error, 'idempotency_keys.key')) {
        const other = await replay();
        if (other) return other;
      }
      if (isUniqueViolation(error, 'bill_lines.order_item_id')) throw changed();
      if (isBatchAssertionFailure(error) || isUniqueViolation(error, 'bills.invoice_sequence')) {
        // The coupon or the points went meanwhile: say so, in the same words as before.
        if (offer) await quote();
        // Another bill of the outlet took the number: try the next one. Anything else
        // (an order confirmed or billed meanwhile) means the screen is out of date.
        const moved = (await repo.lastInvoiceNumber(tdb, branch.id, fy)) !== last;
        if (moved && attempt < ISSUE_ATTEMPTS) continue;
        throw changed();
      }
      throw error;
    }
  }
  return { bill: await getBill(tdb, ctx, billId), replayed: false };
}

const changed = () =>
  errors.conflict('The orders of this table changed. Check the bill and issue it again.');
