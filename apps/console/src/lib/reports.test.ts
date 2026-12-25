import type { OperationsReportDto, ProfitReportDto, SalesReportDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import {
  cellText,
  groupLabel,
  hourLabel,
  istInputToMs,
  msToIstInput,
  operationsTables,
  periodText,
  profitTables,
  reportCsv,
  salesTables,
} from './reports';

const scope = { from: '2026-12-01', to: '2026-12-02', branches: [{ id: 'b', name: 'MG Road' }] };

describe('report labels', () => {
  it('name periods and hours', () => {
    expect(groupLabel('2026-12-14', 'week')).toBe('Week of 14 Dec 2026');
    expect(groupLabel('2026-12', 'month')).toBe('Dec 2026');
    expect(groupLabel('2026', 'year')).toBe('2026');
    expect(periodText('2026-12-01', '2026-12-01')).toBe('1 Dec 2026');
    expect([0, 9, 12, 23].map(hourLabel)).toEqual(['12 am', '9 am', '12 pm', '11 pm']);
  });

  it('read and write shift times as India time, wherever the browser is', () => {
    const ms = Date.UTC(2026, 11, 1, 18, 45);
    expect(msToIstInput(ms)).toBe('2026-12-02T00:15');
    expect(istInputToMs('2026-12-02T00:15')).toBe(ms);
    expect(istInputToMs('')).toBeNaN();
  });

  it('show each kind of figure in its own way', () => {
    expect(cellText(123_450, 'money')).toBe('₹1,234.50');
    expect(cellText(90 * 60_000, 'time')).toBe('1 h 30 min');
    expect(cellText(-250, 'share')).toBe('−2.5 %');
    expect(cellText(-0, 'money')).toBe('₹0.00');
    expect(cellText(null, 'money')).toBe('—');
  });
});

describe('profit tables', () => {
  const report: ProfitReportDto = {
    ...scope,
    netSalesMinor: 1_000_00,
    cost: { recipeMinor: 300_00, wastageMinor: 20_00, correctionMinor: -5_00, totalMinor: 315_00 },
    recipeCoverageBps: 10_000,
    foodCostBps: 3_000,
    grossProfitMinor: 685_00,
    runningCosts: [{ name: 'Shop rent', category: 'rent', amountMinor: 100_00 }],
    operatingProfitMinor: 585_00,
    discounts: {
      bills: 1,
      totalMinor: 30_00,
      staffMinor: 10_00,
      couponMinor: 20_00,
      pointsMinor: 0,
      shareBps: 300,
    },
    dishes: [],
  };

  it('say what is recorded and what is estimated, and add up', () => {
    const rows = profitTables(report)[0]?.rows ?? [];
    expect(rows.map((r) => r[1])).toEqual([
      'Recorded',
      'Estimated',
      'Recorded',
      'Recorded',
      'Estimated',
      'Estimated, by day',
      'Estimated',
    ]);
    const amounts = rows.map((r) => r[2] as number);
    expect(amounts.slice(0, 4).reduce((a, b) => a + b, 0)).toBe(amounts[4]);
    expect((amounts[4] ?? 0) + (amounts[5] ?? 0)).toBe(amounts[6]);
  });

  it('become a CSV with plain numbers and units in the headings', () => {
    const csv = reportCsv(['Profit report', '=Spice'], profitTables(report));
    expect(csv).toContain("Profit report\r\n'=Spice\r\n");
    expect(csv).toContain('Line,Basis,Amount (₹)\r\nSales before GST,Recorded,1000\r\n');
    expect(csv).toContain('Ingredients the dishes sold should have used,Estimated,-300\r\n');
  });
});

describe('sales and operations tables', () => {
  it('list every day, newest first, and outlets only when there are several', () => {
    const report = {
      ...scope,
      totals: {},
      days: [{ day: '2026-12-01', salesMinor: 500, bills: 1, platformOrders: 0 }],
      byBranch: [{ branchId: 'b', name: 'MG Road', salesMinor: 500, bills: 1, platformOrders: 0 }],
      byPayment: [],
      byCategory: [{ name: null, quantity: 1, salesMinor: 5 }],
      byDish: [],
      bySource: [],
    } as unknown as SalesReportDto;
    const tables = salesTables(report, 'day');
    expect(tables.map((t) => t.title)).not.toContain('Sales by outlet');
    expect(tables.find((t) => t.title === 'Sales by day')?.rows).toEqual([
      ['2 Dec 2026', 0, 0, 0],
      ['1 Dec 2026', 1, 0, 500],
    ]);
    expect(tables.find((t) => t.title === 'Sales by category')?.rows[0]?.[0]).toBe(
      'Not on the menu',
    );
  });

  it('name the outlet of a station and table only when there are several', () => {
    const report = {
      ...scope,
      orders: {},
      lostReasons: [],
      stations: [{ name: 'Tandoor', branchName: 'MG Road', count: 1 }],
      slowDishes: [],
      byTable: [{ id: 't', code: 'T1', branchName: 'MG Road', sittings: 1, averageMs: null }],
    } as unknown as OperationsReportDto;
    const first = (r: OperationsReportDto) => operationsTables(r).map((t) => t.rows[0]?.[0]);
    expect(first(report)).toEqual(expect.arrayContaining(['Tandoor', 'T1']));
    const two = { ...report, branches: [...scope.branches, { id: 'c', name: 'Koramangala' }] };
    expect(first(two)).toEqual(expect.arrayContaining(['Tandoor · MG Road', 'T1 · MG Road']));
  });
});
