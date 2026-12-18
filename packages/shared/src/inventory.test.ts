import { describe, expect, it } from 'vitest';
import {
  costInput,
  createIngredientSchema,
  formatQuantity,
  isLowStock,
  openingStockSchema,
  parseCostPer1000,
  parseQuantity,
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
