import { describe, expect, it } from 'vitest';
import {
  costInput,
  createIngredientSchema,
  formatQuantity,
  isLowStock,
  openingStockSchema,
  parseCostPer1000,
  parseQuantity,
  foodCostBps,
  formatFoodCost,
  recipeCostMinor,
  recipeSchema,
  quantityInput,
  stockValueMinor,
  updateIngredientSchema,
} from './inventory';

describe('inventory quantities', () => {
  it('shows quantities in the friendliest unit and reads typed ones back to whole small units', () => {
    expect(formatQuantity(1250, 'g')).toBe('1.25 kg');
    expect(formatQuantity(250, 'ml')).toBe('250 ml');
    expect(formatQuantity(-1500, 'ml')).toBe('−1.5 L');
    expect(formatQuantity(1, 'pc')).toBe('1 pc');
    expect(formatQuantity(12, 'pc')).toBe('12 pcs');

    expect(parseQuantity('1.25', 'g')).toBe(1250);
    expect(parseQuantity('2', 'ml')).toBe(2000);
    expect(parseQuantity('0.005', 'g')).toBe(5);
    expect(parseQuantity('1,000', 'g')).toBe(1_000_000);
    expect(parseQuantity('12', 'pc')).toBe(12);
    expect(parseQuantity('-3', 'pc')).toBe(-3);
    expect(parseQuantity('1.5', 'pc')).toBeNull();
    expect(parseQuantity('1.2345', 'g')).toBeNull();
    expect(parseQuantity('abc', 'g')).toBeNull();
    expect(parseQuantity('', 'g')).toBeNull();
    expect(parseQuantity('2000000', 'g')).toBeNull();

    for (const [q, unit] of [
      [1250, 'g'],
      [5, 'ml'],
      [-2500, 'g'],
      [7, 'pc'],
      [3000, 'g'],
    ] as const) {
      expect(parseQuantity(quantityInput(q, unit), unit)).toBe(q);
    }
    expect(quantityInput(3000, 'g')).toBe('3');
  });

  it('values stock from the cost per 1,000 units, rounding half away from zero', () => {
    expect(stockValueMinor(2500, 40_000)).toBe(100_000); // 2.5 kg at ₹400/kg = ₹1,000
    expect(stockValueMinor(1, 1)).toBe(0);
    expect(stockValueMinor(500, 1)).toBe(1);
    expect(stockValueMinor(-500, 40_000)).toBe(-20_000);
    expect(stockValueMinor(0, 40_000)).toBe(0);
  });

  it('reads costs typed per kg, litre or piece and shows them back', () => {
    expect(parseCostPer1000('400', 'g')).toBe(40_000);
    expect(parseCostPer1000('62.5', 'ml')).toBe(6_250);
    expect(parseCostPer1000('5', 'pc')).toBe(500_000);
    expect(parseCostPer1000('0', 'g')).toBe(0);
    expect(parseCostPer1000('-1', 'g')).toBeNull();
    expect(parseCostPer1000('1.234', 'g')).toBeNull();
    expect(parseCostPer1000('10000000', 'g')).toBeNull();
    expect(costInput(40_000, 'g')).toBe('400');
    expect(costInput(6_250, 'ml')).toBe('62.5');
    expect(costInput(500_000, 'pc')).toBe('5');
  });

  it('flags low stock only when a reorder level is set', () => {
    expect(isLowStock(1000, 1000)).toBe(true);
    expect(isLowStock(-5, 0)).toBe(true);
    expect(isLowStock(1001, 1000)).toBe(false);
    expect(isLowStock(-5, null)).toBe(false);
  });

  it('checks ingredient and opening stock input', () => {
    expect(createIngredientSchema.safeParse({ name: ' Paneer ', unit: 'g' }).data).toEqual({
      name: 'Paneer',
      unit: 'g',
    });
    expect(createIngredientSchema.safeParse({ name: 'X', unit: 'kg' }).success).toBe(false);
    expect(createIngredientSchema.safeParse({ name: '', unit: 'g' }).success).toBe(false);
    expect(createIngredientSchema.safeParse({ name: 'X', unit: 'g', tenantId: 't' }).success).toBe(
      false,
    );
    expect(updateIngredientSchema.safeParse({ category: '' }).data).toEqual({ category: null });
    expect(updateIngredientSchema.safeParse({}).success).toBe(false);
    expect(openingStockSchema.safeParse({ quantity: 0 }).success).toBe(true);
    expect(openingStockSchema.safeParse({ quantity: -1 }).success).toBe(false);
    expect(openingStockSchema.safeParse({ quantity: 1.5 }).success).toBe(false);
  });
});

describe('recipes', () => {
  it('cost a portion exactly and round once', () => {
    // 150 g at ₹400/kg + 15 ml at ₹150/L = 6000 + 225.
    expect(
      recipeCostMinor([
        { quantity: 150, costPer1000Minor: 40_000 },
        { quantity: 15, costPer1000Minor: 15_000 },
      ]),
    ).toBe(6_225);
    // Three lines of 0.4 paise each: rounded once to 1, not three times to 0.
    expect(recipeCostMinor(Array(3).fill({ quantity: 4, costPer1000Minor: 100 }))).toBe(1);
    expect(recipeCostMinor([{ quantity: 5, costPer1000Minor: 100 }])).toBe(1);
    expect(recipeCostMinor([])).toBe(0);
    expect(() => recipeCostMinor([{ quantity: -1, costPer1000Minor: 1 }])).toThrow(RangeError);
    expect(() => recipeCostMinor([{ quantity: 1, costPer1000Minor: 0.5 }])).toThrow(RangeError);
  });
 
  it('give food cost as a share of the price', () => {
    expect(foodCostBps(6_225, 18_000)).toBe(3_458);
    expect(foodCostBps(1, 3)).toBe(3_333);
    expect(foodCostBps(1, 8)).toBe(1_250);
    expect(foodCostBps(1, 80_000)).toBe(0);
    expect(foodCostBps(20_000, 10_000)).toBe(20_000);
    expect(foodCostBps(100, 0)).toBeNull();
    expect(formatFoodCost(3_458)).toBe('34.6%');
    expect(formatFoodCost(3_000)).toBe('30%');
  });
 
  it('check recipe input', () => {
    const id = '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b';
    expect(recipeSchema.safeParse({ lines: [] }).success).toBe(true);
    expect(recipeSchema.safeParse({ lines: [{ ingredientId: id, quantity: 150 }] }).success).toBe(
      true,
    );
    for (const lines of [
      [{ ingredientId: id, quantity: 0 }],
      [{ ingredientId: id, quantity: 2.5 }],
      [{ ingredientId: 'x', quantity: 1 }],
      [
        { ingredientId: id, quantity: 1 },
        { ingredientId: id, quantity: 2 },
      ],
    ]) {
      expect(recipeSchema.safeParse({ lines }).success).toBe(false);
    }
  });
});