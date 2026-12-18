import { describe, expect, it } from 'vitest';
import {
  createAddonGroupSchema,
  createCategorySchema,
  createItemSchema,
  DEFAULT_TAX_RATE_BPS,
  setAvailabilitySchema,
  updateAddonGroupSchema,
  updateCategorySchema,
  updateItemSchema,
} from './menu';

const CATEGORY = '01a25819-9000-7000-8000-000000000001';
const GROUP = '01a25819-9000-7000-8000-000000000002';

const item = {
  categoryId: CATEGORY,
  name: ' Paneer Tikka ',
  foodType: 'veg',
  variants: [
    { name: 'Half', priceMinor: 18000 },
    { name: 'Full', priceMinor: 32000 },
  ],
};

describe('category schemas', () => {
  it('trims and turns a blank description into null', () => {
    expect(createCategorySchema.parse({ name: ' Starters ', description: '  ' })).toEqual({
      name: 'Starters',
      description: null,
    });
    expect(updateCategorySchema.parse({ sortOrder: 2 })).toEqual({ sortOrder: 2 });
  });

  it('rejects empty, long or unknown input', () => {
    for (const body of [
      {},
      { name: ' ' },
      { name: 'x'.repeat(61) },
      { name: 'A', description: 'x'.repeat(201) },
      { name: 'A', tenantId: CATEGORY },
    ]) {
      expect(createCategorySchema.safeParse(body).success).toBe(false);
    }
    expect(updateCategorySchema.safeParse({}).success).toBe(false);
  });
});

describe('item schemas', () => {
  it('applies defaults: 5 % GST, no add-ons', () => {
    const parsed = createItemSchema.parse(item);
    expect(parsed.name).toBe('Paneer Tikka');
    expect(parsed.taxRateBps).toBe(DEFAULT_TAX_RATE_BPS);
    expect(parsed.addonGroupIds).toEqual([]);
  });

  it.each([
    ['no variants', { variants: [] }],
    [
      'duplicate variant names',
      {
        variants: [
          { name: 'Full', priceMinor: 1 },
          { name: ' full', priceMinor: 2 },
        ],
      },
    ],
    ['a fractional price', { variants: [{ name: 'Regular', priceMinor: 10.5 }] }],
    ['a negative price', { variants: [{ name: 'Regular', priceMinor: -1 }] }],
    ['a price above ₹1,00,000', { variants: [{ name: 'Regular', priceMinor: 10_000_001 }] }],
    ['a GST rate off the 0.25 % steps', { taxRateBps: 510 }],
    ['a GST rate above 40 %', { taxRateBps: 4025 }],
    ['an unknown food type', { foodType: 'vegan' }],
    ['a repeated add-on group', { addonGroupIds: [GROUP, GROUP] }],
    [
      'eleven variants',
      { variants: Array.from({ length: 11 }, (_, i) => ({ name: `V${i}`, priceMinor: 1 })) },
    ],
    ['a price as text', { variants: [{ name: 'Regular', priceMinor: '100' }] }],
  ])('rejects %s', (_, patch) => {
    expect(createItemSchema.safeParse({ ...item, ...patch }).success).toBe(false);
  });

  it('requires the version and every field when saving', () => {
    expect(updateItemSchema.safeParse({ ...item, version: 1 }).success).toBe(false); // no taxRateBps/addonGroupIds
    expect(
      updateItemSchema.parse({
        ...item,
        description: null,
        version: 3,
        taxRateBps: 1800,
        addonGroupIds: [GROUP],
      }).version,
    ).toBe(3);
    expect(
      updateItemSchema.safeParse({ ...item, taxRateBps: 500, addonGroupIds: [] }).success,
    ).toBe(false);
  });

  it('accepts only the three availability states', () => {
    expect(setAvailabilitySchema.parse({ availability: 'sold_out' })).toEqual({
      availability: 'sold_out',
    });
    expect(setAvailabilitySchema.safeParse({ availability: 'gone' }).success).toBe(false);
  });
});

describe('add-on group schemas', () => {
  const group = {
    name: 'Toppings',
    options: [
      { name: 'Cheese', priceMinor: 3000, foodType: 'veg' },
      { name: 'Chicken', priceMinor: 6000, foodType: 'non_veg' },
    ],
  };

  it('defaults to an optional single choice', () => {
    const parsed = createAddonGroupSchema.parse(group);
    expect([parsed.minSelect, parsed.maxSelect]).toEqual([0, 1]);
  });

  it('checks the selection rules against the options', () => {
    expect(createAddonGroupSchema.safeParse({ ...group, minSelect: 2, maxSelect: 1 }).success).toBe(
      false,
    );
    expect(createAddonGroupSchema.safeParse({ ...group, maxSelect: 3 }).success).toBe(false);
    expect(createAddonGroupSchema.safeParse({ ...group, maxSelect: 0 }).success).toBe(false);
    expect(createAddonGroupSchema.safeParse({ ...group, options: [] }).success).toBe(false);
    expect(
      createAddonGroupSchema.safeParse({
        ...group,
        options: [group.options[0], { ...group.options[0], priceMinor: 1 }],
      }).success,
    ).toBe(false);
    expect(createAddonGroupSchema.parse({ ...group, minSelect: 1, maxSelect: 2 }).maxSelect).toBe(
      2,
    );
  });

  it('requires the version when saving', () => {
    const full = { ...group, minSelect: 0, maxSelect: 1 };
    expect(updateAddonGroupSchema.safeParse(full).success).toBe(false);
    expect(updateAddonGroupSchema.parse({ ...full, version: 1 }).version).toBe(1);
  });
});
