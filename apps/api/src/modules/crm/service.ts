import {
  maskPhone,
  segmentsOf,
  tierFor,
  type AdjustPointsInput,
  type BillCustomerDto,
  type CreateCustomerInput,
  type CustomerListDto,
  type CustomerProfileDto,
  type CustomerRowDto,
  type CustomerSegment,
  type CustomerSort,
  type UpdateCustomerInput,
} from '@dinegrid/shared';
import { runBatch } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { authorize, can } from '../../middleware/permissions';
import { auditEntry, type AuditActor } from '../audit/service';
import * as customerRepo from '../customers/repo';
import * as loyaltyRepo from '../loyalty/repo';
import * as loyalty from '../loyalty/service';
import { requireFeature } from '../subscriptions/service';
import * as repo from './repo';

/**
 * Customers for staff (Task 6.1, D-236), behind the plan feature `loyalty`. Lists show the
 * number masked; a profile shows it in full to people who may see customers. Whoever may
 * prepare bills can look a customer up by the whole number, or add one, and gets back only
 * what the bill needs. Phone numbers never go into the activity log.
 */

const outlets = (ctx: TenantContext) =>
  ctx.membership.allBranches ? null : ctx.membership.branchIds;

const PROFILE_ROWS = 20;
const FAVOURITES = 5;

function toRow(c: repo.CustomerFigures, now: number): CustomerRowDto {
  const figures = {
    visits: Number(c.visits),
    recentVisits: Number(c.recent_visits),
    spentMinor: Number(c.spent),
    lastVisitAt: c.last_visit_at,
  };
  return {
    id: c.id,
    name: c.name,
    phoneMasked: maskPhone(c.phone),
    verified: c.verified === 1,
    marketingOptIn: c.marketing_opt_in === 1,
    visits: figures.visits,
    lastVisitAt: figures.lastVisitAt,
    spentMinor: figures.spentMinor,
    points: c.points,
    segments: segmentsOf(figures, now),
  };
}

export async function listCustomers(
  tdb: TenantDb,
  ctx: TenantContext,
  query: {
    search?: string | undefined;
    segment?: CustomerSegment | undefined;
    optedIn: boolean;
    sort: CustomerSort;
    limit: number;
    offset: number;
  },
  now: number,
): Promise<CustomerListDto> {
  await requireFeature(tdb, now, 'loyalty');
  authorize(ctx, 'customer.view');
  const rows = await repo.listCustomers(tdb, outlets(ctx), query, now);
  return { customers: rows.map((r) => toRow(r, now)), total: Number(rows[0]?.total ?? 0) };
}

/** The customer with figures over the member's outlets; 404 when they never came to one. */
async function figuresOf(tdb: TenantDb, ctx: TenantContext, id: string, now: number) {
  const [row] = isUuid(id)
    ? await repo.listCustomers(tdb, outlets(ctx), { id, sort: 'recent', limit: 1, offset: 0 }, now)
    : [];
  if (!row) throw errors.notFound('Customer');
  return row;
}

export async function profile(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  now: number,
): Promise<CustomerProfileDto> {
  await requireFeature(tdb, now, 'loyalty');
  authorize(ctx, 'customer.view');
  const figures = await figuresOf(tdb, ctx, id, now);
  const scope = outlets(ctx);
  const [customer, settings, spent, favourites, bills, ledger, feedback] = await Promise.all([
    customerRepo.findCustomer(tdb, id),
    loyalty.settingsOf(tdb),
    loyaltyRepo.spentBy(tdb, id),
    repo.favourites(tdb, id, scope, FAVOURITES),
    repo.billsOf(tdb, id, scope, PROFILE_ROWS),
    loyaltyRepo.ledger(tdb, id, PROFILE_ROWS),
    can(ctx, 'feedback.view') ? repo.feedbackOf(tdb, id, scope, PROFILE_ROWS) : [],
  ]);
  if (!customer) throw errors.notFound('Customer');
  const row = toRow(figures, now);
  const paid = bills.filter((b) => b.status === 'paid');
  return {
    ...row,
    phone: customer.phone,
    note: customer.note,
    since: customer.createdAt,
    prefersVeg: customer.prefersVeg,
    tier: settings.enabled ? (tierFor(settings.tiers, spent)?.name ?? null) : null,
    averageMinor:
      paid.length === 0
        ? null
        : Math.round(paid.reduce((sum, b) => sum + b.totalMinor, 0) / paid.length),
    favourites: favourites.map((f) => ({ name: f.name, quantity: Number(f.quantity) })),
    bills,
    ledger: ledger.map(({ e, invoiceNumber, byName }) => ({
      id: e.id,
      kind: e.kind,
      points: e.points,
      balanceAfter: e.balanceAfter,
      invoiceNumber,
      reason: e.reason,
      by: e.createdByUserId && byName ? { userId: e.createdByUserId, displayName: byName } : null,
      at: e.createdAt,
    })),
    feedback,
  };
}

/** Finding and adding a customer belongs to preparing a bill as much as to managing them. */
async function mayFind(tdb: TenantDb, ctx: TenantContext, now: number) {
  await requireFeature(tdb, now, 'loyalty');
  if (!can(ctx, 'bill.manage') && !can(ctx, 'customer.manage')) throw errors.forbidden();
}

export async function lookup(
  tdb: TenantDb,
  ctx: TenantContext,
  phone: string,
  now: number,
): Promise<BillCustomerDto | null> {
  await mayFind(tdb, ctx, now);
  const found = await repo.findByPhone(tdb, phone);
  return found ? loyalty.billCustomer(tdb, found) : null;
}

/** Adds a customer; a number already known answers with that customer, unchanged. */
export async function createCustomer(
  tdb: TenantDb,
  ctx: TenantContext,
  input: CreateCustomerInput,
  now: number,
  actor: AuditActor,
): Promise<{ customer: BillCustomerDto; existed: boolean }> {
  await mayFind(tdb, ctx, now);
  const known = async () => {
    const found = await repo.findByPhone(tdb, input.phone);
    return found ? { customer: await loyalty.billCustomer(tdb, found), existed: true } : null;
  };
  const before = await known();
  if (before) return before;
  const id = newId();
  try {
    await runBatch(tdb.db, [
      repo.insertCustomer(tdb, { id, phone: input.phone, name: input.name }, now),
      audit(tdb, actor, 'customer.created', id, {}, now),
    ]);
  } catch (error) {
    if (isUniqueViolation(error, 'customers.phone')) {
      const other = await known();
      if (other) return other;
    }
    throw error;
  }
  const row = await customerRepo.findCustomer(tdb, id);
  if (!row) throw errors.notFound('Customer');
  return { customer: await loyalty.billCustomer(tdb, row), existed: false };
}

const audit = (
  tdb: TenantDb,
  actor: AuditActor,
  action: 'customer.created' | 'customer.updated' | 'customer.deleted' | 'loyalty.adjusted',
  id: string,
  data: Record<string, unknown>,
  now: number,
) =>
  auditEntry(
    tdb.db,
    actor,
    { tenantId: tdb.tenantId, action, entityType: 'customer', entityId: id, data },
    now,
  );

async function managed(tdb: TenantDb, ctx: TenantContext, id: string, now: number) {
  await requireFeature(tdb, now, 'loyalty');
  authorize(ctx, 'customer.manage');
  await figuresOf(tdb, ctx, id, now);
  const row = await customerRepo.findCustomer(tdb, id);
  if (!row) throw errors.notFound('Customer');
  return row;
}

export async function updateCustomer(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: UpdateCustomerInput,
  now: number,
  actor: AuditActor,
): Promise<CustomerProfileDto> {
  const current = await managed(tdb, ctx, id, now);
  // Which fields changed, never what they say: names and notes are personal.
  const fields = (['name', 'note', 'marketingOptIn'] as const).filter(
    (k) => input[k] !== current[k],
  );
  if (fields.length > 0) {
    await runBatch(tdb.db, [
      repo.updateCustomer(tdb, id, {
        ...input,
        ...(fields.includes('marketingOptIn') ? { marketingAt: now } : {}),
      }),
      audit(tdb, actor, 'customer.updated', id, { fields }, now),
    ]);
  }
  return profile(tdb, ctx, id, now);
}

export async function adjustPoints(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: AdjustPointsInput,
  now: number,
  actor: AuditActor,
): Promise<CustomerProfileDto> {
  await managed(tdb, ctx, id, now);
  const userId = actor.userId;
  if (!userId) throw errors.forbidden();
  try {
    await runBatch(tdb.db, [
      ...loyaltyRepo.addPoints(
        tdb,
        {
          id: input.requestId,
          customerId: id,
          kind: 'adjust',
          points: input.points,
          billId: null,
          reason: input.reason,
          userId,
        },
        now,
      ),
      audit(
        tdb,
        actor,
        'loyalty.adjusted',
        id,
        { points: input.points, reason: input.reason },
        now,
      ),
    ]);
  } catch (error) {
    if (!isUniqueViolation(error, 'loyalty_entries.id')) throw error;
    const kept = await loyaltyRepo.findEntry(tdb, input.requestId);
    if (kept?.customerId !== id || kept.points !== input.points) {
      throw errors.conflict('This correction was already sent with other details');
    }
  }
  return profile(tdb, ctx, id, now);
}

/** Only people who cover every outlet may remove a customer: they are the whole restaurant's. */
export async function deleteCustomer(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  now: number,
  actor: AuditActor,
): Promise<void> {
  const customer = await managed(tdb, ctx, id, now);
  if (!ctx.membership.allBranches) throw errors.forbidden();
  await runBatch(tdb.db, [
    ...repo.deleteCustomer(tdb, id, customer.phone),
    audit(tdb, actor, 'customer.deleted', id, {}, now),
  ]);
}
