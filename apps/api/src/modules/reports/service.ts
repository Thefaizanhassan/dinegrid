import {
  daysIn,
  istDayKey,
  istDayStart,
  periodBefore,
  runningCostShare,
  RUNNING_COSTS_MAX,
  shareBps,
  shiftWorked,
  type KitchenTimesDto,
  type OperationsReportDto,
  type ProfitReportDto,
  type ReportQuery,
  type RunningCostDto,
  type RunningCostInput,
  type SalesFigures,
  type SalesReportDto,
  type StaffReportDto,
} from '@dinegrid/shared';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import { runBatch } from '../../db/client';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { DAY_MS } from '../../lib/time';
import { authorize, can, inBranchScope } from '../../middleware/permissions';
import { listShifts } from '../attendance/repo';
import { auditEntry, type AuditActor } from '../audit/service';
import { findBranch } from '../branches/repo';
import { dishFigures } from '../inventory/repo';
import { requireFeature, requireUsable } from '../subscriptions/service';
import * as costs from './costs/repo';
import * as repo from './repo';
import { coveredBranches, reportScope } from './scope';

/** Sales, profit, operations and staff reports (Phase 7, D-240 to D-243). */

const DISHES_SHOWN = 300;
/** More kinds of dish than any menu sells in three years; totals are taken over all of them. */
const DISHES_READ = 20_000;
const TABLES_SHOWN = 100;

/** Ledger costs are in thousandths of a paisa. Never "−0". */
const paise = (per1000: number) => Math.round(per1000 / 1000) || 0;

/** What the Reports page may offer: the outlets, and whether all may be shown at once. */
export async function reportOptions(tdb: TenantDb, ctx: TenantContext, now: number) {
  const ent = await requireFeature(tdb, now, 'advanced_reports');
  const kinds = {
    money: can(ctx, 'report.financial.view'),
    operations: can(ctx, 'report.operations.view'),
    staff: can(ctx, 'report.staff.view'),
    costs: can(ctx, 'expense.manage'),
  };
  if (!Object.values(kinds).some(Boolean)) throw errors.forbidden();
  const branches = await coveredBranches(tdb, ctx);
  return {
    ...kinds,
    allOutlets:
      branches.length === 1 || (ent.plan?.features.includes('multi_branch_reports') ?? false),
    branches: branches.map((b) => ({ id: b.id, name: b.name, archived: b.status !== 'active' })),
  };
}

type Day = { branchId: string; day: string } & SalesFigures;

/** Bills and platform orders by outlet and day, as one list. */
async function salesDays(tdb: TenantDb, period: repo.Scope) {
  const [billed, platform] = await Promise.all([
    repo.billsByDay(tdb, period),
    repo.platformByDay(tdb, period),
  ]);
  const key = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
  const days: Day[] = [
    ...billed.map((r) => ({
      branchId: r.branchId,
      day: key(r.day),
      salesMinor: r.salesMinor,
      bills: r.bills,
      platformOrders: 0,
    })),
    ...platform.map((r) => ({
      branchId: r.branchId,
      day: key(r.day),
      salesMinor: r.salesMinor,
      bills: 0,
      platformOrders: r.orders,
    })),
  ];
  return { days, platform };
}

function addUp<K extends string>(rows: Day[], by: (d: Day) => K): Map<K, SalesFigures> {
  const sums = new Map<K, SalesFigures>();
  for (const d of rows) {
    const sum = sums.get(by(d)) ?? { salesMinor: 0, bills: 0, platformOrders: 0 };
    sums.set(by(d), {
      salesMinor: sum.salesMinor + d.salesMinor,
      bills: sum.bills + d.bills,
      platformOrders: sum.platformOrders + d.platformOrders,
    });
  }
  return sums;
}
const NONE: SalesFigures = { salesMinor: 0, bills: 0, platformOrders: 0 };

export async function salesReport(
  tdb: TenantDb,
  ctx: TenantContext,
  query: ReportQuery,
  now: number,
): Promise<SalesReportDto> {
  const { period, ...scope } = await reportScope(tdb, ctx, query, 'report.financial.view', now);
  const earlier = periodBefore(scope.from, scope.to);
  const [sales, before, bill, byPayment, byCategory, bySource, dishes] = await Promise.all([
    salesDays(tdb, period),
    salesDays(tdb, {
      branchIds: period.branchIds,
      from: istDayStart(earlier.from),
      to: period.from,
    }),
    repo.billTotals(tdb, period),
    repo.byPayment(tdb, period),
    repo.byCategory(tdb, period),
    repo.bySource(tdb, period),
    dishFigures(tdb, period, DISHES_SHOWN),
  ]);
  const byBranch = addUp(sales.days, (d) => d.branchId);
  return {
    ...scope,
    totals: {
      ...(addUp(sales.days, () => 'all').get('all') ?? NONE),
      itemsMinor: bill?.itemsMinor ?? 0,
      discountMinor: bill?.discountMinor ?? 0,
      serviceChargeMinor: bill?.serviceChargeMinor ?? 0,
      taxMinor: bill?.taxMinor ?? 0,
      roundOffMinor: bill?.roundOffMinor ?? 0,
      creditedMinor: bill?.creditedMinor ?? 0,
      billedMinor: bill?.billedMinor ?? 0,
      platformMinor: sales.platform.reduce((sum, p) => sum + p.salesMinor, 0),
    },
    previous: addUp(before.days, () => 'all').get('all') ?? NONE,
    days: [...addUp(sales.days, (d) => d.day)]
      .map(([day, figures]) => ({ day, ...figures }))
      .sort((a, b) => (a.day < b.day ? -1 : 1)),
    byBranch: scope.branches
      .map((b) => ({ branchId: b.id, name: b.name, ...(byBranch.get(b.id) ?? NONE) }))
      .sort((a, b) => b.salesMinor - a.salesMinor),
    byPayment,
    byCategory,
    bySource,
    byDish: dishes.map(({ key, name, variantName, quantity, salesMinor }) => ({
      key,
      name,
      variantName,
      quantity,
      salesMinor,
    })),
  };
}

export async function profitReport(
  tdb: TenantDb,
  ctx: TenantContext,
  query: ReportQuery,
  now: number,
): Promise<ProfitReportDto> {
  const { period, ...scope } = await reportScope(tdb, ctx, query, 'report.financial.view', now);
  const [bill, platform, stock, dishes, running] = await Promise.all([
    repo.billTotals(tdb, period),
    repo.platformByDay(tdb, period),
    repo.stockCosts(tdb, period),
    dishFigures(tdb, period, DISHES_READ),
    costs.listCosts(tdb, period.branchIds),
  ]);
  const netSalesMinor = (bill?.netMinor ?? 0) + platform.reduce((sum, p) => sum + p.netMinor, 0);
  const cost = {
    recipeMinor: paise(stock.sale),
    wastageMinor: paise(stock.wastage),
    correctionMinor: paise(stock.correction),
  };
  const totalMinor = cost.recipeMinor + cost.wastageMinor + cost.correctionMinor;
  const grossProfitMinor = netSalesMinor - totalMinor;
  const sum = (pick: (d: (typeof dishes)[number]) => number) =>
    dishes.reduce((total, d) => total + pick(d), 0);
  const recipeSales = sum((d) => d.recipeSalesMinor);
  const runningCosts = running
    .map((c) => ({
      name: c.name,
      category: c.category,
      amountMinor: runningCostShare(c, scope.from, scope.to),
    }))
    .filter((c) => c.amountMinor > 0)
    .sort((a, b) => b.amountMinor - a.amountMinor);
  const discountMinor = bill?.discountMinor ?? 0;
  const couponMinor = bill?.couponMinor ?? 0;
  const pointsMinor = bill?.pointsMinor ?? 0;
  return {
    ...scope,
    netSalesMinor,
    cost: { ...cost, totalMinor },
    recipeCoverageBps: shareBps(
      recipeSales,
      sum((d) => d.salesMinor),
    ),
    foodCostBps: shareBps(paise(sum((d) => d.cost1000)), recipeSales),
    grossProfitMinor,
    runningCosts: runningCosts.length > 0 ? runningCosts : null,
    operatingProfitMinor:
      runningCosts.length > 0
        ? grossProfitMinor - runningCosts.reduce((total, c) => total + c.amountMinor, 0)
        : null,
    discounts: {
      bills: bill?.discountedBills ?? 0,
      totalMinor: discountMinor,
      staffMinor: discountMinor - couponMinor - pointsMinor,
      couponMinor,
      pointsMinor,
      shareBps: shareBps(discountMinor, bill?.itemsMinor ?? 0),
    },
    dishes: dishes.slice(0, DISHES_SHOWN).map((d) => {
      const known = d.recipeQuantity > 0;
      const costMinor = known ? paise(d.cost1000) : null;
      const marginMinor = costMinor === null ? null : d.recipeSalesMinor - costMinor;
      return {
        key: d.key,
        name: d.name,
        variantName: d.variantName,
        quantity: d.quantity,
        salesMinor: d.salesMinor,
        recipeQuantity: d.recipeQuantity,
        costMinor,
        marginMinor,
        marginBps: marginMinor === null ? null : shareBps(marginMinor, d.recipeSalesMinor),
      };
    }),
  };
}

const NO_TIMES: KitchenTimesDto = {
  count: 0,
  waitMs: null,
  cookMs: null,
  serveMs: null,
  totalMs: null,
};

export async function operationsReport(
  tdb: TenantDb,
  ctx: TenantContext,
  query: ReportQuery,
  now: number,
): Promise<OperationsReportDto> {
  const { period, ...scope } = await reportScope(tdb, ctx, query, 'report.operations.view', now);
  const [statuses, reasons, hours, kitchen, sittings, tables] = await Promise.all([
    repo.ordersByStatus(tdb, period),
    repo.lostReasons(tdb, period),
    repo.byHour(tdb, period),
    repo.kitchenTimes(tdb, period),
    repo.sittingsByTable(tdb, period),
    repo.tablesByBranch(tdb, period.branchIds),
  ]);
  const count = (status: string) => statuses.find((s) => s.status === status)?.count ?? 0;
  const placed = statuses.reduce((sum, s) => sum + s.count, 0);
  const total = (pick: (t: (typeof sittings)[number]) => number) =>
    sittings.reduce((sum, t) => sum + pick(t), 0);
  const seated = total((t) => t.sittings);
  const timed = total((t) => t.timed);
  // An outlet opened within the period has fewer days to fill its tables.
  const tableDays = tables.reduce((sum, b) => {
    const opened = istDayKey(b.createdAt);
    const from = opened > scope.from ? opened : scope.from;
    return from > scope.to ? sum : sum + b.tables * daysIn(from, scope.to);
  }, 0);
  return {
    ...scope,
    orders: {
      placed,
      confirmed: count('confirmed'),
      rejected: count('rejected'),
      cancelled: count('cancelled'),
      waiting: count('placed'),
      lostBps: shareBps(count('rejected') + count('cancelled'), placed),
    },
    lostReasons: reasons,
    hours,
    kitchen: kitchen.all ?? NO_TIMES,
    stations: kitchen.stations,
    slowDishes: kitchen.slow,
    tables: {
      sittings: seated,
      averageMs: timed > 0 ? Math.round(total((t) => t.totalMs) / timed) : null,
      tables: tables.reduce((sum, b) => sum + b.tables, 0),
      turnoverCenti: tableDays > 0 ? Math.round((seated * 100) / tableDays) : null,
      occupiedMsPerTableDay:
        tableDays > 0 && timed > 0 ? Math.round(total((t) => t.totalMs) / tableDays) : null,
    },
    byTable: sittings.slice(0, TABLES_SHOWN).map((t) => ({
      id: t.id,
      code: t.code,
      branchName: t.branchName,
      sittings: t.sittings,
      averageMs: t.timed > 0 ? Math.round(t.totalMs / t.timed) : null,
    })),
  };
}

export async function staffReport(
  tdb: TenantDb,
  ctx: TenantContext,
  query: ReportQuery,
  now: number,
): Promise<StaffReportDto> {
  const { period, ...scope } = await reportScope(tdb, ctx, query, 'report.staff.view', now);
  const [people, did, shifts] = await Promise.all([
    repo.staffList(tdb, period.branchIds),
    repo.staffActions(tdb, period),
    listShifts(tdb, period),
  ]);
  const of = (rows: { who: string; count: number; amount: number }[], who: string) =>
    rows.find((r) => r.who === who);
  const staff = people.map((p) => {
    const own = shifts
      .filter((s) => s.membershipId === p.membershipId)
      .map((s) => shiftWorked(s.startedAt, s.endedAt, now));
    const taken = of(did.taken, p.userId);
    const served = of(did.served, p.userId);
    const calls = of(did.calls, p.userId);
    return {
      here: p.here === 1,
      membershipId: p.membershipId,
      name: p.name,
      role: p.role,
      active: p.active === 1,
      ordersTaken: taken?.count ?? 0,
      ordersTakenMinor: taken?.amount ?? 0,
      ordersConfirmed: of(did.confirmed, p.userId)?.count ?? 0,
      tablesServed: of(did.tables, p.membershipId)?.count ?? 0,
      dishesServed: served?.count ?? 0,
      serveMs: served?.amount ?? null,
      callsAnswered: calls?.count ?? 0,
      answerMs: calls?.amount ?? null,
      billsIssued: of(did.billed, p.userId)?.count ?? 0,
      paymentsMinor: of(did.paid, p.userId)?.amount ?? 0,
      discountsMinor: of(did.discounts, p.userId)?.amount ?? 0,
      shifts: own.length,
      workedMs: own.reduce((sum, s) => sum + s.workedMs, 0),
      shiftsToCheck: own.filter((s) => s.check).length,
    };
  });
  // Those who work here now, and those who no longer do but did something in the period.
  const active = (s: (typeof staff)[number]) =>
    s.ordersTaken + s.ordersConfirmed + s.tablesServed + s.dishesServed > 0 ||
    s.callsAnswered + s.billsIssued + s.paymentsMinor + s.discountsMinor + s.shifts > 0;
  return {
    ...scope,
    staff: staff.filter((s) => (s.here && s.active) || active(s)).map(({ here: _here, ...s }) => s),
  };
}

// ---------------------------------------------------------------- running costs (D-241)

const costDto = (c: costs.RunningCost): RunningCostDto => ({
  id: c.id,
  branchId: c.branchId,
  category: c.category,
  name: c.name,
  amountMinor: c.amountMinor,
  fromMonth: c.fromMonth,
  toMonth: c.toMonth,
  version: c.version,
});

async function costsOpen(tdb: TenantDb, ctx: TenantContext, now: number) {
  await requireFeature(tdb, now, 'advanced_reports');
  authorize(ctx, 'expense.manage');
}

export async function listRunningCosts(tdb: TenantDb, ctx: TenantContext, now: number) {
  await costsOpen(tdb, ctx, now);
  const branches = await coveredBranches(tdb, ctx);
  const rows = await costs.listCosts(
    tdb,
    branches.map((b) => b.id),
  );
  return rows.map(costDto);
}

async function costBranch(tdb: TenantDb, ctx: TenantContext, branchId: string) {
  authorize(ctx, 'expense.manage', { branchId });
  if (!(await findBranch(tdb, branchId))) throw errors.notFound('Branch');
}

async function ownCost(tdb: TenantDb, ctx: TenantContext, id: string) {
  const row = isUuid(id) ? await costs.findCost(tdb, id) : undefined;
  if (!row || !inBranchScope(ctx, row.branchId)) throw errors.notFound('Running cost');
  return row;
}

export async function addRunningCost(
  tdb: TenantDb,
  ctx: TenantContext,
  input: RunningCostInput,
  now: number,
  actor: AuditActor,
) {
  await costsOpen(tdb, ctx, now);
  await costBranch(tdb, ctx, input.branchId);
  await requireUsable(tdb, now);
  if ((await costs.listCosts(tdb, [input.branchId])).length >= RUNNING_COSTS_MAX) {
    throw errors.conflict(
      `An outlet can list at most ${RUNNING_COSTS_MAX} costs. Remove some first.`,
    );
  }
  const id = newId();
  await runBatch(tdb.db, [
    costs.insertCost(tdb, { id, ...input, createdAt: now, updatedAt: now }),
    costAudit(tdb, actor, 'running_cost.created', id, input, now),
  ]);
  return costDto(await ownCost(tdb, ctx, id));
}

export async function updateRunningCost(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  { version, ...input }: RunningCostInput & { version: number },
  now: number,
  actor: AuditActor,
) {
  await costsOpen(tdb, ctx, now);
  await ownCost(tdb, ctx, id);
  await costBranch(tdb, ctx, input.branchId);
  await requireUsable(tdb, now);
  try {
    await runBatch(tdb.db, [
      batchAssertion(tdb.db, 'cost_unchanged', costs.costUnchanged(tdb, id, version)),
      costs.updateCost(tdb, id, { ...input, version: version + 1, updatedAt: now }),
      costAudit(tdb, actor, 'running_cost.updated', id, input, now),
    ]);
  } catch (error) {
    if (isBatchAssertionFailure(error)) {
      throw errors.conflict('Someone else changed this cost. Check it and save again.');
    }
    throw error;
  }
  return costDto(await ownCost(tdb, ctx, id));
}

export async function deleteRunningCost(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  now: number,
  actor: AuditActor,
) {
  await costsOpen(tdb, ctx, now);
  const row = await ownCost(tdb, ctx, id);
  await requireUsable(tdb, now);
  await runBatch(tdb.db, [
    costs.deleteCost(tdb, id),
    costAudit(tdb, actor, 'running_cost.deleted', id, row, now),
  ]);
}

function costAudit(
  tdb: TenantDb,
  actor: AuditActor,
  action: 'running_cost.created' | 'running_cost.updated' | 'running_cost.deleted',
  id: string,
  { name, branchId, amountMinor }: Pick<RunningCostInput, 'name' | 'branchId' | 'amountMinor'>,
  now: number,
) {
  return auditEntry(
    tdb.db,
    actor,
    {
      tenantId: tdb.tenantId,
      action,
      entityType: 'running_cost',
      entityId: id,
      data: { name, branchId, amountMinor },
    },
    now,
  );
}
