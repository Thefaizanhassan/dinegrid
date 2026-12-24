import { z } from 'zod';
import { mobileNumberSchema } from './auth';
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

/** What a stock line is flagged with: below zero (always), or at its reorder level. */
export function stockFlag(quantity: number, reorderLevel: number | null) {
  if (quantity < 0) return 'below_zero' as const;
  return isLowStock(quantity, reorderLevel) ? ('low' as const) : null;
}
export type StockFlag = ReturnType<typeof stockFlag>;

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

// ------------------------------------------------ counts, wastage, adjustments (Task 5.4)

/** One count covers up to this many ingredients; more are counted in a second one. */
export const STOCK_COUNT_LINES_MAX = 200;

const optionalReason = z
  .string()
  .trim()
  .max(STOCK_REASON_MAX_LENGTH, `At most ${STOCK_REASON_MAX_LENGTH} characters`)
  .transform((v) => (v === '' ? null : v))
  .nullable();

const oncePerIngredient = (lines: readonly { ingredientId: string }[]) =>
  new Set(lines.map((l) => l.ingredientId)).size === lines.length;

/**
 * What was found on the shelves of one outlet. `requestId` is made once by the browser per
 * count, so sending it again records nothing twice.
 */
export const stockCountSchema = z.strictObject({
  requestId: z.uuid(),
  reason: optionalReason.optional(),
  lines: z
    .array(z.strictObject({ ingredientId: z.uuid('Choose an ingredient'), quantity: level }))
    .min(1, 'Count at least one ingredient')
    .max(STOCK_COUNT_LINES_MAX, `At most ${STOCK_COUNT_LINES_MAX} ingredients in one count`)
    .refine(oncePerIngredient, 'Each ingredient once'),
});
export type StockCountInput = z.infer<typeof stockCountSchema>;

/**
 * Wastage takes `quantity` away; an adjustment adds it (or takes it away when negative).
 * Both say why.
 */
export const stockChangeSchema = z
  .strictObject({
    requestId: z.uuid(),
    kind: z.enum(['wastage', 'adjustment']),
    quantity: z
      .number()
      .int('Whole grams, millilitres or pieces')
      .min(-STOCK_QUANTITY_MAX, 'Too much')
      .max(STOCK_QUANTITY_MAX, 'Too much')
      .refine((v) => v !== 0, 'Cannot be zero'),
    reason: z
      .string()
      .trim()
      .min(1, 'Say why')
      .max(STOCK_REASON_MAX_LENGTH, `At most ${STOCK_REASON_MAX_LENGTH} characters`),
  })
  .refine((v) => v.kind === 'adjustment' || v.quantity > 0, {
    path: ['quantity'],
    message: 'Type how much was wasted, above zero',
  });
export type StockChangeInput = z.infer<typeof stockChangeSchema>;

// ------------------------------------------------ suppliers, purchase orders (Task 5.5)

export const SUPPLIER_NAME_MAX_LENGTH = 100;
export const SUPPLIER_NOTE_MAX_LENGTH = 300;
export const SUPPLIERS_MAX = 500;
export const PURCHASE_LINES_MAX = 60;

const supplierNote = z
  .string()
  .trim()
  .max(SUPPLIER_NOTE_MAX_LENGTH, `At most ${SUPPLIER_NOTE_MAX_LENGTH} characters`)
  .transform((v) => (v === '' ? null : v))
  .nullable();

export const supplierSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1, 'Enter a name')
    .max(SUPPLIER_NAME_MAX_LENGTH, `At most ${SUPPLIER_NAME_MAX_LENGTH} characters`),
  phone: mobileNumberSchema.nullable(),
  note: supplierNote,
});
export type SupplierInput = z.infer<typeof supplierSchema>;

/**
 * draft (may be edited) → sent → part received → received. A draft or sent order can be
 * cancelled; one received in part is closed short: the rest is not coming.
 */
export const PURCHASE_ORDER_STATUSES = [
  'draft',
  'sent',
  'part_received',
  'received',
  'closed',
  'cancelled',
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const PURCHASE_ORDER_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  draft: 'Draft',
  sent: 'Sent',
  part_received: 'Part received',
  received: 'Received',
  closed: 'Closed short',
  cancelled: 'Cancelled',
};

const purchaseQuantity = z
  .number()
  .int('Whole grams, millilitres or pieces')
  .min(1, 'More than zero')
  .max(STOCK_QUANTITY_MAX, 'Too much');

const purchaseLines = z
  .array(
    z.strictObject({
      ingredientId: z.uuid('Choose an ingredient'),
      quantity: purchaseQuantity,
      costPer1000Minor: cost,
    }),
  )
  .min(1, 'Add at least one ingredient')
  .max(PURCHASE_LINES_MAX, `At most ${PURCHASE_LINES_MAX} ingredients`)
  .refine(oncePerIngredient, 'Each ingredient once: add the quantities together');

export const purchaseOrderSchema = z.strictObject({
  supplierId: z.uuid('Choose a supplier'),
  note: supplierNote,
  lines: purchaseLines,
});
export type PurchaseOrderInput = z.infer<typeof purchaseOrderSchema>;

/** A delivery: what arrived and what it cost. `requestId` as for a stock count. */
export const purchaseReceiptSchema = z.strictObject({
  requestId: z.uuid(),
  note: supplierNote.optional(),
  lines: purchaseLines,
});
export type PurchaseReceiptInput = z.infer<typeof purchaseReceiptSchema>;

/**
 * An ingredient's cost after a delivery: the average of what is on hand and what arrived,
 * weighted by quantity, in whole paise per 1,000 units, rounded half up. Stock below zero
 * counts as none, and a cost never set (0) is replaced rather than averaged in. The server
 * computes the same in SQL inside the receiving batch.
 */
export function weightedAverageCost(
  onHand: number,
  currentCost: number,
  received: number,
  receivedCost: number,
): number {
  const held = currentCost === 0 ? 0n : BigInt(Math.max(onHand, 0));
  const total = held + BigInt(received);
  if (total <= 0n) return currentCost;
  const value = held * BigInt(currentCost) + BigInt(received) * BigInt(receivedCost);
  return Number((value + total / 2n) / total);
}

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
  /** Below zero, or low: shown first where stock needs someone's attention. */
  flag: StockFlag;
  valueMinor: number;
  /** False until the outlet has its first movement for the ingredient. */
  started: boolean;
  updatedAt: number | null;
};

export type BranchStockDto = {
  branchId: string;
  lines: StockLineDto[];
  totalValueMinor: number;
  /** Lines flagged as low or below zero. */
  lowCount: number;
};

/** One line of the low-stock list on the dashboard. */
export type LowStockDto = {
  branchId: string;
  branchName: string;
  ingredient: Pick<IngredientDto, 'id' | 'name' | 'unit'>;
  quantity: number;
  reorderLevel: number | null;
};

export type SupplierDto = {
  id: string;
  name: string;
  phone: string | null;
  note: string | null;
  status: IngredientStatus;
};

export type PurchaseLineDto = {
  ingredient: Pick<IngredientDto, 'id' | 'name' | 'unit'>;
  quantity: number;
  receivedQuantity: number;
  /** The price agreed, in paise per 1,000 units. */
  costPer1000Minor: number;
  amountMinor: number;
};

export type PurchaseReceiptDto = {
  id: string;
  receivedAt: number;
  by: string | null;
  note: string | null;
  amountMinor: number;
  lines: {
    ingredient: Pick<IngredientDto, 'id' | 'name' | 'unit'>;
    quantity: number;
    costPer1000Minor: number;
  }[];
};

export type PurchaseOrderSummaryDto = {
  id: string;
  branchId: string;
  number: number;
  status: PurchaseOrderStatus;
  supplier: Pick<SupplierDto, 'id' | 'name' | 'phone'>;
  lineCount: number;
  amountMinor: number;
  createdAt: number;
  sentAt: number | null;
};

export type PurchaseOrderDto = PurchaseOrderSummaryDto & {
  note: string | null;
  by: string | null;
  lines: PurchaseLineDto[];
  receipts: PurchaseReceiptDto[];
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

// ---------------------------------------------------------------- food cost (Task 5.6)

/** The longest period one report covers. */
export const FOOD_COST_DAYS_MAX = 92;

const dayKey = z.iso.date('Choose a date');
const dayNumber = (key: string) => Date.parse(`${key}T00:00:00Z`) / 86_400_000;

/** India days, both included. */
export const foodCostQuerySchema = z
  .strictObject({ from: dayKey, to: dayKey })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'Must not be before the first day' })
  .refine((v) => dayNumber(v.to) - dayNumber(v.from) < FOOD_COST_DAYS_MAX, {
    path: ['to'],
    message: `At most ${FOOD_COST_DAYS_MAX} days`,
  });
export type FoodCostQuery = z.infer<typeof foodCostQuerySchema>;

/** Confirmed orders of one price option in the period; `cost1000` is Σ quantity × cost. */
export type FoodCostDishRow = {
  key: string;
  name: string;
  variantName: string;
  quantity: number;
  /** Before tax, add-ons included. */
  salesMinor: number;
  /** Order lines and sales for which stock was taken by a recipe. */
  /** How many of them took stock by a recipe. */
  recipeQuantity: number;
  recipeSalesMinor: number;
  cost1000: number;
};

/** One ingredient's ledger in the period; quantities signed as in the ledger. */
export type FoodCostIngredientRow = {
  ingredient: Pick<IngredientDto, 'id' | 'name' | 'unit'>;
  /** Balance when the period began. */
  openingQuantity: number;
  /** Opening stock and deliveries. */
  addedQuantity: number;
  saleQuantity: number;
  wastageQuantity: number;
  /** Counts and adjustments: what the ledger did not know about. */
  correctedQuantity: number;
  counts: number;
  /** Σ quantity × cost at the time, for each group. */
  sale1000: number;
  wastage1000: number;
  corrected1000: number;
};

export type FoodCostDishDto = {
  key: string;
  name: string;
  variantName: string;
  quantity: number;
  /** How many were sold with a recipe: the food cost and its share are of these only. */
  recipeQuantity: number;
  salesMinor: number | null;
  /** Null when no recipe took stock for any of them. */
  costMinor: number | null;
  foodCostBps: number | null;
};

export type FoodCostIngredientDto = {
  ingredient: Pick<IngredientDto, 'id' | 'name' | 'unit'>;
  openingQuantity: number;
  addedQuantity: number;
  closingQuantity: number;
  /** What the recipes of the dishes sold say was used. */
  expectedQuantity: number;
  /** What really left the shelf; null until it is counted in the period. */
  actualQuantity: number | null;
  wastageQuantity: number;
  /** actual − expected: more used than the recipes explain when above zero. */
  varianceQuantity: number | null;
  varianceMinor: number | null;
};

/** `GET /tenant/branches/:id/food-cost`; sales and percentages need `report.financial.view`. */
export type FoodCostDto = {
  branchId: string;
  from: string;
  to: string;
  salesMinor: number | null;
  /** Sales of dishes with a recipe: what the percentages are shares of. */
  recipeSalesMinor: number | null;
  expectedCostMinor: number;
  wastageCostMinor: number;
  /** Expected cost and every variance found (wastage, counts and adjustments). */
  actualCostMinor: number;
  expectedBps: number | null;
  actualBps: number | null;
  dishes: FoodCostDishDto[];
  ingredients: FoodCostIngredientDto[];
};

/** Paise from Σ quantity × paise per 1,000, rounded once, half away from zero. */
function per1000(total: number): number {
  const value = Math.floor((Math.abs(total) + 500) / 1000);
  return total < 0 ? -value : value === 0 ? 0 : value;
}

/**
 * The food cost report from the outlet's ledger and confirmed orders. Costs are those when
 * each thing happened, so a later price change does not rewrite the past.
 *
 * - expected use: what recipes took for orders, less what cancelled orders put back;
 * - actual use: opening + added − closing balance, known only once counted in the period;
 * - variance: actual − expected (wastage, and what counts and adjustments found).
 */
export function foodCostReport(
  dishes: readonly FoodCostDishRow[],
  ingredients: readonly FoodCostIngredientRow[],
  money: boolean,
): Omit<FoodCostDto, 'branchId' | 'from' | 'to'> {
  const sum = <T>(rows: readonly T[], pick: (row: T) => number) =>
    rows.reduce((total, row) => total + pick(row), 0);
  const sales = sum(dishes, (d) => d.salesMinor);
  const recipeSales = sum(dishes, (d) => d.recipeSalesMinor);
  // The ledger is signed: use is negative there, positive here.
  const expected1000 = -sum(ingredients, (i) => i.sale1000);
  const wastage1000 = -sum(ingredients, (i) => i.wastage1000);
  const variance1000 = wastage1000 - sum(ingredients, (i) => i.corrected1000);
  const expectedCostMinor = per1000(expected1000);
  const actualCostMinor = per1000(expected1000 + variance1000);
  const share = (costMinor: number) =>
    money && costMinor >= 0 ? foodCostBps(costMinor, recipeSales) : null;
  return {
    salesMinor: money ? sales : null,
    recipeSalesMinor: money ? recipeSales : null,
    expectedCostMinor,
    wastageCostMinor: per1000(wastage1000),
    actualCostMinor,
    expectedBps: share(expectedCostMinor),
    actualBps: share(actualCostMinor),
    dishes: dishes.map((d) => {
      const costMinor = d.cost1000 === 0 && d.recipeSalesMinor === 0 ? null : per1000(d.cost1000);
      return {
        key: d.key,
        name: d.name,
        variantName: d.variantName,
        quantity: d.quantity,
        recipeQuantity: d.recipeQuantity,
        salesMinor: money ? d.salesMinor : null,
        costMinor,
        foodCostBps:
          money && costMinor !== null ? foodCostBps(costMinor, d.recipeSalesMinor) : null,
      };
    }),
    ingredients: ingredients.map((i) => {
      const variance = 0 - i.wastageQuantity - i.correctedQuantity;
      const expectedQuantity = 0 - i.saleQuantity;
      const counted = i.counts > 0;
      return {
        ingredient: { id: i.ingredient.id, name: i.ingredient.name, unit: i.ingredient.unit },
        openingQuantity: i.openingQuantity,
        addedQuantity: i.addedQuantity,
        closingQuantity:
          i.openingQuantity +
          i.addedQuantity +
          i.saleQuantity +
          i.wastageQuantity +
          i.correctedQuantity,
        expectedQuantity,
        actualQuantity: counted ? expectedQuantity + variance : null,
        wastageQuantity: 0 - i.wastageQuantity,
        varianceQuantity: counted ? variance : null,
        varianceMinor: counted ? per1000(0 - i.wastage1000 - i.corrected1000) : null,
      };
    }),
  };
}
