import { z } from 'zod';
import type { MediaDto } from './profile';

/**
 * The menu catalogue (Task 2.4). One catalogue per restaurant, shared by its outlets:
 * categories, items with one or more variants (sizes, portions), and add-on groups whose
 * options a guest can pick. Each outlet can mark an item sold out or not sold there.
 *
 * Prices are integer paise. Catalogue entries are archived, never deleted: orders will
 * keep snapshots of names and prices, and archived entries can be restored.
 */

export const MENU_ENTRY_STATUSES = ['active', 'archived'] as const;
export type MenuEntryStatus = (typeof MENU_ENTRY_STATUSES)[number];

/** Veg / non-veg / egg, shown with the familiar green, brown and yellow marks. */
export const FOOD_TYPES = ['veg', 'non_veg', 'egg'] as const;
export type FoodType = (typeof FOOD_TYPES)[number];

/**
 * An item's state in one outlet. `available` is the default and is not stored; `sold_out`
 * is shown greyed out (temporarily out); `hidden` means the outlet does not sell it.
 */
export const ITEM_AVAILABILITY = ['available', 'sold_out', 'hidden'] as const;
export type ItemAvailability = (typeof ITEM_AVAILABILITY)[number];

export const CATEGORY_NAME_MAX_LENGTH = 60;
export const CATEGORY_DESCRIPTION_MAX_LENGTH = 200;
export const ITEM_NAME_MAX_LENGTH = 80;
export const ITEM_DESCRIPTION_MAX_LENGTH = 500;
export const VARIANT_NAME_MAX_LENGTH = 40;
export const ADDON_GROUP_NAME_MAX_LENGTH = 60;
export const ADDON_OPTION_NAME_MAX_LENGTH = 60;
export const MENU_SORT_ORDER_MAX = 10_000;

/** Highest price of one variant or add-on: ₹1,00,000. */
export const MENU_PRICE_MAX_MINOR = 10_000_000;

export const VARIANTS_PER_ITEM_MAX = 10;
export const ADDON_GROUPS_PER_ITEM_MAX = 10;
export const OPTIONS_PER_ADDON_GROUP_MAX = 30;
/** Most options a guest may pick in one group. */
export const ADDON_SELECT_MAX = 20;

/**
 * Size caps per restaurant. They protect the database and the guest page, which loads the
 * whole menu of an outlet at once; they are not plan limits.
 */
export const MENU_CATEGORIES_MAX = 200;
export const MENU_ITEMS_MAX = 2000;
export const ADDON_GROUPS_MAX = 300;

/**
 * GST rate of an item in basis points (500 = 5 %). Any rate from 0 to 40 % in steps of
 * 0.25 % is accepted, because slabs change (decision D-095); most restaurant food is 5 %.
 */
export const TAX_RATE_MAX_BPS = 4000;
export const TAX_RATE_STEP_BPS = 25;
export const DEFAULT_TAX_RATE_BPS = 500;

const name = (label: string, max: number) =>
  z
    .string(`${label} is required`)
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);

/** Optional text: blank becomes null. */
const optionalText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be at most ${max} characters`)
    .transform((v) => (v === '' ? null : v))
    .nullable();

const sortOrder = z.number().int().min(0).max(MENU_SORT_ORDER_MAX);

export const priceMinorSchema = z
  .number('Enter a price')
  .int('Prices are whole paise')
  .min(0, 'Price cannot be negative')
  .max(MENU_PRICE_MAX_MINOR, 'Price must be at most ₹1,00,000');

export const taxRateBpsSchema = z
  .number('Enter a GST rate')
  .int()
  .min(0, 'GST rate cannot be negative')
  .max(TAX_RATE_MAX_BPS, 'GST rate must be at most 40 %')
  .refine((v) => v % TAX_RATE_STEP_BPS === 0, 'Use steps of 0.25 %');

/** Names in one list must differ (case and surrounding spaces ignored). */
function distinctNames<T extends { name: string }>(list: T[], ctx: z.RefinementCtx, what: string) {
  const seen = new Set<string>();
  list.forEach((entry, i) => {
    const key = entry.name.toLowerCase();
    if (seen.has(key)) {
      ctx.addIssue({ code: 'custom', path: [i, 'name'], message: `${what} names must differ` });
    }
    seen.add(key);
  });
}

function distinctIds(list: string[], ctx: z.RefinementCtx, message: string) {
  if (new Set(list).size !== list.length) ctx.addIssue({ code: 'custom', message });
}

// ---------------------------------------------------------------- categories

export const createCategorySchema = z.strictObject({
  name: name('Category name', CATEGORY_NAME_MAX_LENGTH),
  description: optionalText('Description', CATEGORY_DESCRIPTION_MAX_LENGTH).optional(),
  sortOrder: sortOrder.optional(),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

/**
 * The order of the menu's active categories, first to last (D-246). It must name every
 * active category once, so two people arranging at the same time cannot lose one.
 */
export const reorderCategoriesSchema = z.strictObject({
  categoryIds: z
    .array(z.string().min(1).max(64))
    .min(1, 'List the categories in order')
    .max(MENU_CATEGORIES_MAX)
    .superRefine((ids, ctx) => distinctIds(ids, ctx, 'Each category can appear only once')),
});
export type ReorderCategoriesInput = z.infer<typeof reorderCategoriesSchema>;

export const updateCategorySchema = z
  .strictObject({
    name: name('Category name', CATEGORY_NAME_MAX_LENGTH),
    description: optionalText('Description', CATEGORY_DESCRIPTION_MAX_LENGTH),
    sortOrder,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

// ---------------------------------------------------------------- items

/** A variant; `id` keeps an existing one (and its id) when an item is saved again. */
export const variantInputSchema = z.strictObject({
  id: z.uuid().optional(),
  name: name('Variant name', VARIANT_NAME_MAX_LENGTH),
  priceMinor: priceMinorSchema,
});
export type VariantInput = z.infer<typeof variantInputSchema>;

const variants = z
  .array(variantInputSchema, 'Add at least one price')
  .min(1, 'Add at least one price')
  .max(VARIANTS_PER_ITEM_MAX, `At most ${VARIANTS_PER_ITEM_MAX} variants`)
  .superRefine((list, ctx) => distinctNames(list, ctx, 'Variant'));

const addonGroupIds = z
  .array(z.uuid('Choose an add-on group'))
  .max(ADDON_GROUPS_PER_ITEM_MAX, `At most ${ADDON_GROUPS_PER_ITEM_MAX} add-on groups`)
  .superRefine((list, ctx) => distinctIds(list, ctx, 'An add-on group is listed twice'));

const itemFields = {
  categoryId: z.uuid('Choose a category'),
  name: name('Item name', ITEM_NAME_MAX_LENGTH),
  description: optionalText('Description', ITEM_DESCRIPTION_MAX_LENGTH),
  foodType: z.enum(FOOD_TYPES, 'Choose veg, non-veg or egg'),
  taxRateBps: taxRateBpsSchema,
  variants,
  addonGroupIds,
  sortOrder,
};

export const createItemSchema = z.strictObject({
  ...itemFields,
  description: itemFields.description.optional(),
  taxRateBps: taxRateBpsSchema.default(DEFAULT_TAX_RATE_BPS),
  addonGroupIds: addonGroupIds.default([]),
  sortOrder: sortOrder.optional(),
});
export type CreateItemInput = z.infer<typeof createItemSchema>;

/**
 * Saves the whole item. `version` must be the one loaded (409 otherwise). Variants listed
 * with an `id` are kept and updated, those without are added, and those left out are
 * archived; add-on groups are replaced by the list given.
 */
export const updateItemSchema = z.strictObject({
  version: z.number().int().min(1),
  ...itemFields,
  sortOrder: sortOrder.optional(),
});
export type UpdateItemInput = z.infer<typeof updateItemSchema>;

export const setAvailabilitySchema = z.strictObject({
  availability: z.enum(ITEM_AVAILABILITY, 'Choose available, sold out or hidden'),
});
export type SetAvailabilityInput = z.infer<typeof setAvailabilitySchema>;

// ---------------------------------------------------------------- add-on groups

export const addonOptionInputSchema = z.strictObject({
  id: z.uuid().optional(),
  name: name('Option name', ADDON_OPTION_NAME_MAX_LENGTH),
  priceMinor: priceMinorSchema,
  foodType: z.enum(FOOD_TYPES, 'Choose veg, non-veg or egg'),
});
export type AddonOptionInput = z.infer<typeof addonOptionInputSchema>;

const addonGroupFields = {
  name: name('Group name', ADDON_GROUP_NAME_MAX_LENGTH),
  /** Fewest options a guest must pick (0 = optional). */
  minSelect: z.number().int().min(0).max(ADDON_SELECT_MAX),
  /** Most options a guest may pick. */
  maxSelect: z.number().int().min(1, 'Allow at least one choice').max(ADDON_SELECT_MAX),
  options: z
    .array(addonOptionInputSchema)
    .min(1, 'Add at least one option')
    .max(OPTIONS_PER_ADDON_GROUP_MAX, `At most ${OPTIONS_PER_ADDON_GROUP_MAX} options`)
    .superRefine((list, ctx) => distinctNames(list, ctx, 'Option')),
};

function selectionRules(
  v: { minSelect: number; maxSelect: number; options: unknown[] },
  ctx: z.RefinementCtx,
) {
  if (v.minSelect > v.maxSelect) {
    ctx.addIssue({
      code: 'custom',
      path: ['minSelect'],
      message: 'The minimum cannot be above the maximum',
    });
  }
  if (v.maxSelect > v.options.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['maxSelect'],
      message: 'The maximum cannot be above the number of options',
    });
  }
}

export const createAddonGroupSchema = z
  .strictObject({
    ...addonGroupFields,
    minSelect: addonGroupFields.minSelect.default(0),
    maxSelect: addonGroupFields.maxSelect.default(1),
  })
  .superRefine(selectionRules);
export type CreateAddonGroupInput = z.infer<typeof createAddonGroupSchema>;

/** Saves the whole group, like `updateItemSchema` (options left out are archived). */
export const updateAddonGroupSchema = z
  .strictObject({ version: z.number().int().min(1), ...addonGroupFields })
  .superRefine(selectionRules);
export type UpdateAddonGroupInput = z.infer<typeof updateAddonGroupSchema>;

// ---------------------------------------------------------------- DTOs

export type MenuCategoryDto = {
  id: string;
  name: string;
  description: string | null;
  sortOrder: number;
  status: MenuEntryStatus;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export type MenuVariantDto = { id: string; name: string; priceMinor: number; sortOrder: number };

export type MenuItemDto = {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  foodType: FoodType;
  taxRateBps: number;
  image: MediaDto | null;
  /** Active variants, in order. */
  variants: MenuVariantDto[];
  /** Linked add-on groups, in order (archived groups included; they are not offered). */
  addonGroupIds: string[];
  /** Outlets where the item is not simply available. */
  outlets: { branchId: string; availability: Exclude<ItemAvailability, 'available'> }[];
  sortOrder: number;
  status: MenuEntryStatus;
  version: number;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export type AddonOptionDto = {
  id: string;
  name: string;
  priceMinor: number;
  foodType: FoodType;
  sortOrder: number;
};

export type AddonGroupDto = {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  /** Active options, in order. */
  options: AddonOptionDto[];
  status: MenuEntryStatus;
  version: number;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

/** The catalogue as staff edit it. */
export type MenuCatalogueDto = {
  categories: MenuCategoryDto[];
  items: MenuItemDto[];
  addonGroups: AddonGroupDto[];
};

/**
 * The menu of one outlet as it is offered: active categories with their active items
 * (except those the outlet hides), active variants and active add-on groups. Guests and
 * order pricing read this shape.
 */
export type OutletMenuDto = {
  branchId: string;
  /** Whether the prices include GST (otherwise GST is added to an order; D-125). */
  pricesIncludeTax: boolean;
  /** The restaurant's GST rate, 0 when it charges none (D-186); every dish has it. */
  gstRateBps: number;
  /** Service charge a bill starts with, 0 when there is none (D-187). */
  serviceChargeBps: number;
  categories: {
    id: string;
    name: string;
    description: string | null;
    items: {
      id: string;
      name: string;
      description: string | null;
      foodType: FoodType;
      taxRateBps: number;
      imageUrl: string | null;
      availability: Exclude<ItemAvailability, 'hidden'>;
      variants: { id: string; name: string; priceMinor: number }[];
      addonGroups: {
        id: string;
        name: string;
        minSelect: number;
        maxSelect: number;
        options: { id: string; name: string; priceMinor: number; foodType: FoodType }[];
      }[];
    }[];
  }[];
};
