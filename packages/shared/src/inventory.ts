import { z } from 'zod';
import { fractionOf } from './money';

/**
 * Inventory (Phase 5, D-207, D-222). Ingredients belong to the restaurant; stock is kept
 * per outlet as a ledger of movements with the balance beside it.
 *
 * Quantities are whole numbers in the smallest unit: grams, millilitres or pieces. Costs
 * are integer paise per 1,000 units (per kg, per litre, per 1,000 pieces), so nothing
 * fractional is stored.
 */

export const INVENTORY_UNITS = ['g', 'ml', 'pc'] as const;
export type InventoryUnit = (typeof INVENTORY_UNITS)[number];

/** How a unit is shown and typed: kilograms, litres, pieces. */
export const UNIT_LABELS: Record<InventoryUnit, { small: string; large: string; name: string }> = {
  g: { small: 'g', large: 'kg', name: 'Weight (kg, g)' },
  ml: { small: 'ml', large: 'L', name: 'Volume (L, ml)' },
  pc: { small: 'pc', large: 'pcs', name: 'Pieces' },
};

export const INGREDIENT_STATUSES = ['active', 'archived'] as const;
export type IngredientStatus = (typeof INGREDIENT_STATUSES)[number];

/**
 * Why stock changed. All are listed now so the ledger never needs rebuilding; each phase
 * task starts writing its own kinds (5.1 opening, 5.3 sale and sale_reversal, 5.4 count,
 * wastage and adjustment, 5.5 receipt).
 */
export const STOCK_MOVEMENT_KINDS = [
  'opening',
  'receipt',
  'sale',
  'sale_reversal',
  'count',
  'wastage',
  'adjustment',
] as const;
export type StockMovementKind = (typeof STOCK_MOVEMENT_KINDS)[number];

export const STOCK_MOVEMENT_LABELS: Record<StockMovementKind, string> = {
  opening: 'Opening stock',
  receipt: 'Received',
  sale: 'Used by orders',
  sale_reversal: 'Order turned down or cancelled',
  count: 'Stock count',
  wastage: 'Wastage',
  adjustment: 'Adjustment',
};

export const INGREDIENT_NAME_MAX_LENGTH = 80;
export const INGREDIENT_CATEGORY_MAX_LENGTH = 40;
export const STOCK_REASON_MAX_LENGTH = 200;
/** 1,000 tonnes (or kilolitres, or a million pieces ×1,000): far above any kitchen. */
export const STOCK_QUANTITY_MAX = 1_000_000_000;
/** ₹10 lakh per kg, litre or 1,000 pieces. */
export const INGREDIENT_COST_MAX_MINOR = 100_000_000;
export const INGREDIENTS_MAX = 2_000;
export const STOCK_MOVEMENTS_PAGE = 50;

// ---------------------------------------------------------------- quantities and costs

/** Shows a quantity in its friendliest unit: 1250 g → "1.25 kg", 250 ml → "250 ml", 12 pc → "12 pcs". */
export function formatQuantity(quantity: number, unit: InventoryUnit): string {
  const sign = quantity < 0 ? '−' : '';
  const abs = Math.abs(quantity);
  if (unit === 'pc') return `${sign}${abs.toLocaleString('en-IN')} ${abs === 1 ? 'pc' : 'pcs'}`;
  const { small, large } = UNIT_LABELS[unit];
  if (abs >= 1000) {
    const value = (abs / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 });
    return `${sign}${value} ${large}`;
  }
  return `${sign}${abs} ${small}`;
}

/**
 * Reads what a person typed in the large unit (kg, L) or pieces into whole small units:
 * "1.25" kg → 1250 g. Up to three decimals for kg and L, none for pieces. `null` when it
 * is not a number in that form.
 */
export function parseQuantity(text: string, unit: InventoryUnit): number | null {
  const trimmed = text.trim().replace(/,/g, '');
  const pattern = unit === 'pc' ? /^-?\d+$/ : /^-?\d+(\.\d{1,3})?$/;
  if (!pattern.test(trimmed)) return null;
  const negative = trimmed.startsWith('-');
  const [whole = '0', fraction = ''] = trimmed.replace('-', '').split('.');
  const value =
    unit === 'pc' ? Number(whole) : Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  if (!Number.isSafeInteger(value) || value > STOCK_QUANTITY_MAX) return null;
  return negative ? -value : value;
}

/** The large-unit text for a quantity, for an input's starting value: 1250 g → "1.25". */
export function quantityInput(quantity: number, unit: InventoryUnit): string {
  if (unit === 'pc') return String(quantity);
  const sign = quantity < 0 ? '-' : '';
  const abs = Math.abs(quantity);
  const fraction = String(abs % 1000)
    .padStart(3, '0')
    .replace(/0+$/, '');
  return `${sign}${Math.floor(abs / 1000)}${fraction ? `.${fraction}` : ''}`;
}

/** What `quantity` small units cost at `costPer1000Minor`, in paise, rounded half away from zero. */
export function stockValueMinor(quantity: number, costPer1000Minor: number): number {
  const value = fractionOf(costPer1000Minor, Math.abs(quantity), 1000);
  return quantity < 0 ? -value : value;
}

/**
 * A cost as people say it: per kg, per litre, or per piece. For pieces the stored cost is
 * per 1,000 pieces, so the cost of one piece is that ÷ 1,000 paise (may have decimals).
 */
export function costLabel(unit: InventoryUnit): string {
  return unit === 'g' ? 'per kg' : unit === 'ml' ? 'per litre' : 'per piece';
}

/** Rupees typed for one kg, litre or piece → stored paise per 1,000 units. `null` if not money. */
export function parseCostPer1000(text: string, unit: InventoryUnit): number | null {
  const trimmed = text.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [whole = '0', fraction = ''] = trimmed.split('.');
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  const stored = unit === 'pc' ? paise * 1000 : paise;
  return Number.isSafeInteger(stored) && stored <= INGREDIENT_COST_MAX_MINOR ? stored : null;
}

/** Stored paise per 1,000 units → rupees per kg, litre or piece, for an input. */
export function costInput(costPer1000Minor: number, unit: InventoryUnit): string {
  const paise = unit === 'pc' ? costPer1000Minor / 1000 : costPer1000Minor;
  return (paise / 100).toFixed(unit === 'pc' && paise % 1 !== 0 ? 5 : 2).replace(/\.?0+$/, '');
}

/** Whether a balance is at or below its reorder level (no level: never low). */
export function isLowStock(quantity: number, reorderLevel: number | null): boolean {
  return reorderLevel !== null && quantity <= reorderLevel;
}

// ---------------------------------------------------------------- input

const ingredientName = z
  .string()
  .trim()
  .min(1, 'Enter a name')
  .max(INGREDIENT_NAME_MAX_LENGTH, `At most ${INGREDIENT_NAME_MAX_LENGTH} characters`);
const category = z
  .string()
  .trim()
  .max(INGREDIENT_CATEGORY_MAX_LENGTH, `At most ${INGREDIENT_CATEGORY_MAX_LENGTH} characters`)
  .transform((v) => (v === '' ? null : v))
  .nullable();
const cost = z
  .number()
  .int('Whole paise')
  .min(0, 'Cannot be negative')
  .max(INGREDIENT_COST_MAX_MINOR, 'Too high');
const level = z
  .number()
  .int('Whole grams, millilitres or pieces')
  .min(0, 'Cannot be negative')
  .max(STOCK_QUANTITY_MAX, 'Too high');

export const createIngredientSchema = z.strictObject({
  name: ingredientName,
  unit: z.enum(INVENTORY_UNITS, 'Choose how it is measured'),
  category: category.optional(),
  costPer1000Minor: cost.optional(),
});
export type CreateIngredientInput = z.infer<typeof createIngredientSchema>;

/** `unit` may change only while no outlet has any stock movement for the ingredient. */
export const updateIngredientSchema = z
  .strictObject({
    name: ingredientName,
    unit: z.enum(INVENTORY_UNITS),
    category,
    costPer1000Minor: cost,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateIngredientInput = z.infer<typeof updateIngredientSchema>;

/** Opening stock for one ingredient in one outlet: only before its first movement there. */
export const openingStockSchema = z.strictObject({
  quantity: level,
  reorderLevel: level.nullable().optional(),
});
export type OpeningStockInput = z.infer<typeof openingStockSchema>;

export const reorderLevelSchema = z.strictObject({ reorderLevel: level.nullable() });
export type ReorderLevelInput = z.infer<typeof reorderLevelSchema>;

// ---------------------------------------------------------------- DTOs

export type IngredientDto = {
  id: string;
  name: string;
  unit: InventoryUnit;
  category: string | null;
  costPer1000Minor: number;
  status: IngredientStatus;
  /** Whether any outlet has a stock movement for it (then the unit is fixed). */
  hasMovements: boolean;
  createdAt: number;
  updatedAt: number;
};

export type IngredientsDto = { ingredients: IngredientDto[] };

export type StockLineDto = {
  ingredient: Pick<IngredientDto, 'id' | 'name' | 'unit' | 'category' | 'costPer1000Minor'>;
  /** Balance in small units; may be below zero (D-207: a sale is never blocked by stock). */
  quantity: number;
  reorderLevel: number | null;
  low: boolean;
  valueMinor: number;
  /** False until the outlet has its first movement for the ingredient. */
  started: boolean;
  updatedAt: number | null;
};

export type BranchStockDto = {
  branchId: string;
  lines: StockLineDto[];
  totalValueMinor: number;
  lowCount: number;
};

export type StockMovementDto = {
  id: string;
  kind: StockMovementKind;
  quantity: number;
  balanceAfter: number;
  reason: string | null;
  by: string | null;
  createdAt: number;
};

export type StockMovementsDto = {
  line: StockLineDto;
  movements: StockMovementDto[];
  nextCursor: string | null;
};

// ---------------------------------------------------------------- recipes (Task 5.2)
 
/**
 * What one portion uses: a recipe belongs to one price option of a dish ("Half", "Full")
 * or to one add-on option ("Extra cheese"). Quantities are whole small units, like stock.
 */
export const RECIPE_LINES_MAX = 30;
/** At most 100 kg, 100 L or 100,000 pieces of one ingredient in one portion. */
export const RECIPE_QUANTITY_MAX = 100_000;
 
export const recipeSchema = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        ingredientId: z.uuid('Choose an ingredient'),
        quantity: z
          .number()
          .int('Whole grams, millilitres or pieces')
          .min(1, 'At least 1')
          .max(RECIPE_QUANTITY_MAX, 'Too much for one portion'),
      }),
    )
    .max(RECIPE_LINES_MAX, `At most ${RECIPE_LINES_MAX} ingredients`)
    .refine((lines) => new Set(lines.map((l) => l.ingredientId)).size === lines.length, {
      message: 'Each ingredient once: add the quantities together',
    }),
});
export type RecipeInput = z.infer<typeof recipeSchema>;
 
/**
 * The cost of one portion in paise: every line's quantity × cost per 1,000 units, added up
 * exactly and rounded once (half up), so the total does not drift with the number of lines.
 */
export function recipeCostMinor(
  lines: readonly { quantity: number; costPer1000Minor: number }[],
): number {
  let total = 0;
  for (const line of lines) {
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 0) {
      throw new RangeError(`quantity must be a non-negative integer, got ${String(line.quantity)}`);
    }
    if (!Number.isSafeInteger(line.costPer1000Minor) || line.costPer1000Minor < 0) {
      throw new RangeError('cost must be non-negative integer paise');
    }
    total += line.quantity * line.costPer1000Minor;
  }
  if (!Number.isSafeInteger(total)) throw new RangeError('recipe cost out of range');
  return Math.floor((total + 500) / 1000);
}
 
/**
 * Food cost as a share of the price, in basis points (3250 = 32.5%), rounded half up.
 * `null` when the price is zero (a free add-on has no food cost percentage).
 */
export function foodCostBps(costMinor: number, priceMinor: number): number | null {
  if (priceMinor <= 0) return null;
  return Math.floor((costMinor * 10_000 * 2 + priceMinor) / (priceMinor * 2));
}
 
/** 3250 → "32.5%", 3000 → "30%". */
export function formatFoodCost(bps: number): string {
  return `${(bps / 100).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;
}
 
/** Food cost at or above this share of the price is flagged (a common kitchen rule of thumb). */
export const FOOD_COST_HIGH_BPS = 4_000;
 
export type RecipeLineDto = {
  ingredient: Pick<IngredientDto, 'id' | 'name' | 'unit' | 'costPer1000Minor' | 'status'>;
  quantity: number;
  /** This line's cost, rounded on its own (the recipe total is rounded once). */
  costMinor: number;
};
 
export type RecipeDto = {
  lines: RecipeLineDto[];
  costMinor: number;
  /** Null when no recipe has been set. */
  updatedAt: number | null;
};
 
export type RecipeTargetDto = {
  id: string;
  name: string;
  priceMinor: number;
  recipe: RecipeDto;
  foodCostBps: number | null;
};
 
export type RecipeItemDto = {
  id: string;
  name: string;
  categoryName: string;
  foodType: string;
  variants: RecipeTargetDto[];
};
 
export type RecipeAddonGroupDto = { id: string; name: string; options: RecipeTargetDto[] };
 
export type RecipesDto = {
  items: RecipeItemDto[];
  addonGroups: RecipeAddonGroupDto[];
  /** Price options of dishes on the menu with no recipe yet. */
  withoutRecipe: number;
};