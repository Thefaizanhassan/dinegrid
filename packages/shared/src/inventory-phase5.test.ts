import { describe, expect, it } from 'vitest';
import {
  foodCostQuerySchema,
  foodCostReport,
  purchaseOrderSchema,
  stockChangeSchema,
  stockCountSchema,
  stockFlag,
  supplierSchema,
  weightedAverageCost,
  type FoodCostIngredientRow,
} from './inventory';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe('stock flags', () => {
  it('flags stock below zero always, and low stock only with a reorder level', () => {
    expect(stockFlag(-1, null)).toBe('below_zero');
    expect(stockFlag(-1, 500)).toBe('below_zero');
    expect(stockFlag(500, 500)).toBe('low');
    expect(stockFlag(0, null)).toBeNull();
    expect(stockFlag(501, 500)).toBeNull();
  });
});

describe('counts and changes', () => {
  it('take each ingredient once, in whole units, zero or more', () => {
    const line = { ingredientId: id(1), quantity: 0 };
    const count = (lines: unknown[]) =>
      stockCountSchema.safeParse({ requestId: id(9), lines }).success;
    expect(count([line])).toBe(true);
    expect(count([])).toBe(false);
    expect(count([line, line])).toBe(false);
    expect(count([{ ...line, quantity: -1 }])).toBe(false);
    expect(count([{ ...line, quantity: 1.5 }])).toBe(false);
  });

  it('need a reason, and wastage above zero', () => {
    const change = (kind: string, quantity: number, reason = 'Spilt') =>
      stockChangeSchema.safeParse({ requestId: id(9), kind, quantity, reason }).success;
    expect(change('wastage', 200)).toBe(true);
    expect(change('wastage', -200)).toBe(false);
    expect(change('adjustment', -200)).toBe(true);
    expect(change('adjustment', 0)).toBe(false);
    expect(change('wastage', 200, '  ')).toBe(false);
  });
});

describe('purchasing', () => {
  it('normalises the supplier phone and refuses repeated or empty lines', () => {
    expect(supplierSchema.parse({ name: ' Fresh Dairy ', phone: '98450 12345', note: '' })).toEqual(
      {
        name: 'Fresh Dairy',
        phone: '+919845012345',
        note: null,
      },
    );
    const line = { ingredientId: id(1), quantity: 1_000, costPer1000Minor: 40_000 };
    const order = (lines: unknown[]) =>
      purchaseOrderSchema.safeParse({ supplierId: id(2), note: null, lines }).success;
    expect(order([line])).toBe(true);
    expect(order([line, line])).toBe(false);
    expect(order([{ ...line, quantity: 0 }])).toBe(false);
    expect(order([])).toBe(false);
  });

  it('averages the cost by quantity in whole paise', () => {
    // 2 kg at ₹400 and 3 kg at ₹450 → ₹430 a kg.
    expect(weightedAverageCost(2_000, 40_000, 3_000, 45_000)).toBe(43_000);
    // Rounded half up: (1×100 + 1×101) ÷ 2 = 100.5 → 101.
    expect(weightedAverageCost(1, 100, 1, 101)).toBe(101);
    // Stock below zero counts as none; a cost never set is replaced, not averaged in.
    expect(weightedAverageCost(-500, 40_000, 1_000, 45_000)).toBe(45_000);
    expect(weightedAverageCost(5_000, 0, 1_000, 45_000)).toBe(45_000);
    // The largest amounts stay exact.
    expect(weightedAverageCost(1e9, 1e8, 1e9, 1e8)).toBe(1e8);
  });
});

describe('food cost', () => {
  it('takes a period of at most 92 India days', () => {
    const ok = (from: string, to: string) => foodCostQuerySchema.safeParse({ from, to }).success;
    expect(ok('2026-12-01', '2026-12-01')).toBe(true);
    expect(ok('2026-10-01', '2026-12-31')).toBe(true);
    expect(ok('2026-09-30', '2026-12-31')).toBe(false);
    expect(ok('2026-12-02', '2026-12-01')).toBe(false);
    expect(ok('2026-02-30', '2026-03-01')).toBe(false);
  });

  /**
   * The worked example (docs/product-overview.md §2.6). Paneer at ₹400 a kg.
   * Began with 2,000 g, bought 3,000 g. Sold 10 half tikkas at ₹180, 150 g each: 1,500 g
   * expected, ₹600 of ₹1,800 = 33.3 %. 200 g was thrown away and the count found 3,100 g
   * where the ledger said 3,300 g. Used: 2,000 + 3,000 − 3,100 = 1,900 g, 400 g (₹160)
   * more than the recipes say; actual food cost ₹760 = 42.2 %.
   */
  const paneer: FoodCostIngredientRow = {
    ingredient: { id: id(1), name: 'Paneer', unit: 'g' },
    openingQuantity: 2_000,
    addedQuantity: 3_000,
    saleQuantity: -1_500,
    wastageQuantity: -200,
    correctedQuantity: -200,
    counts: 1,
    sale1000: -1_500 * 40_000,
    wastage1000: -200 * 40_000,
    corrected1000: -200 * 40_000,
  };
  const tikka = {
    key: id(2),
    name: 'Paneer Tikka',
    variantName: 'Half',
    quantity: 10,
    recipeQuantity: 10,
    salesMinor: 180_000,
    recipeSalesMinor: 180_000,
    cost1000: 1_500 * 40_000,
  };
  const lassi = {
    key: id(3),
    name: 'Lassi',
    variantName: 'Regular',
    quantity: 4,
    recipeQuantity: 0,
    salesMinor: 39_600,
    recipeSalesMinor: 0,
    cost1000: 0,
  };

  it('matches the worked example', () => {
    const report = foodCostReport([tikka, lassi], [paneer], true);
    expect(report).toMatchObject({
      salesMinor: 219_600,
      recipeSalesMinor: 180_000,
      expectedCostMinor: 60_000,
      wastageCostMinor: 8_000,
      actualCostMinor: 76_000,
      expectedBps: 3_333,
      actualBps: 4_222,
    });
    expect(report.dishes.map((d) => [d.name, d.costMinor, d.foodCostBps])).toEqual([
      ['Paneer Tikka', 60_000, 3_333],
      ['Lassi', null, null],
    ]);
    expect(report.ingredients[0]).toMatchObject({
      closingQuantity: 3_100,
      expectedQuantity: 1_500,
      actualQuantity: 1_900,
      wastageQuantity: 200,
      varianceQuantity: 400,
      varianceMinor: 16_000,
    });
  });

  it('knows no actual use without a count, and shows no sales without the permission', () => {
    const uncounted = { ...paneer, counts: 0, correctedQuantity: 0, corrected1000: 0 };
    const report = foodCostReport([tikka], [uncounted], false);
    expect(report.ingredients[0]).toMatchObject({
      actualQuantity: null,
      varianceQuantity: null,
      varianceMinor: null,
      wastageQuantity: 200,
    });
    expect(report).toMatchObject({ salesMinor: null, expectedBps: null, actualBps: null });
    expect(report.dishes[0]).toMatchObject({ salesMinor: null, foodCostBps: null });
  });

  it('is empty, not broken, with nothing sold', () => {
    expect(foodCostReport([], [], true)).toMatchObject({
      salesMinor: 0,
      expectedCostMinor: 0,
      actualCostMinor: 0,
      expectedBps: null,
    });
  });
});
