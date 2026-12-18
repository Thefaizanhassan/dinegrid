import { describe, expect, it } from 'vitest';
import {
  addonPrice,
  choiceRule,
  filterMenu,
  formatInr,
  priceLabel,
  tokenFromPath,
  type MenuCategory,
  type MenuItem,
} from './menu';

function item(name: string, patch: Partial<MenuItem> = {}): MenuItem {
  return {
    id: name,
    name,
    description: null,
    foodType: 'veg',
    taxRateBps: 500,
    imageUrl: null,
    availability: 'available',
    variants: [{ id: `${name}-v`, name: 'Regular', priceMinor: 15000 }],
    addonGroups: [],
    ...patch,
  };
}

const MENU: MenuCategory[] = [
  {
    id: 'starters',
    name: 'Starters',
    description: null,
    items: [
      item('Paneer Tikka', { description: 'Smoky cottage cheese' }),
      item('Chicken Wings', { foodType: 'non_veg' }),
    ],
  },
  {
    id: 'mains',
    name: 'Mains',
    description: null,
    items: [item('Egg Curry', { foodType: 'egg' })],
  },
];

describe('tokenFromPath', () => {
  it('reads the token of a QR address only', () => {
    expect(tokenFromPath(`/t/${'A'.repeat(32)}`)).toBe('A'.repeat(32));
    expect(tokenFromPath('/t/abc/')).toBe('abc');
    expect(tokenFromPath('/t/')).toBeNull();
    expect(tokenFromPath('/t/abc/def')).toBeNull();
    expect(tokenFromPath('/menu')).toBeNull();
    expect(tokenFromPath('/t/%E0%A4%A')).toBeNull();
  });
});

describe('prices', () => {
  it('formats paise for guests', () => {
    expect(formatInr(18000)).toBe('₹180');
    expect(formatInr(18050)).toBe('₹180.50');
    expect(formatInr(12345600)).toBe('₹1,23,456');
  });

  it('labels one or several prices', () => {
    expect(priceLabel([{ id: 'a', name: 'Regular', priceMinor: 15000 }])).toBe('₹150');
    expect(priceLabel([{ id: 'a', name: 'Large', priceMinor: 15000 }])).toBe('Large\u00a0₹150');
    expect(
      priceLabel([
        { id: 'a', name: 'Half', priceMinor: 18000 },
        { id: 'b', name: 'Full', priceMinor: 32000 },
      ]),
    ).toBe('Half\u00a0₹180\u00a0· Full\u00a0₹320');
  });

  it('labels add-on prices and choice rules', () => {
    expect(addonPrice(0)).toBe('Free');
    expect(addonPrice(3000)).toBe('+₹30');
    expect(choiceRule(0, 1)).toBe('Optional');
    expect(choiceRule(0, 3)).toBe('Optional, up to 3');
    expect(choiceRule(1, 1)).toBe('Choose 1');
    expect(choiceRule(1, 2)).toBe('Choose 1 to 2');
  });
});

describe('filterMenu', () => {
  const names = (list: MenuCategory[]) => list.map((c) => [c.name, c.items.map((i) => i.name)]);

  it('keeps everything without a filter', () => {
    expect(filterMenu(MENU, { query: '', vegOnly: false })).toEqual(MENU);
  });

  it('searches names and descriptions, every word, ignoring case and accents', () => {
    expect(names(filterMenu(MENU, { query: 'SMOKY', vegOnly: false }))).toEqual([
      ['Starters', ['Paneer Tikka']],
    ]);
    expect(names(filterMenu(MENU, { query: ' chicken  wings ', vegOnly: false }))).toEqual([
      ['Starters', ['Chicken Wings']],
    ]);
    expect(names(filterMenu(MENU, { query: 'pâneer', vegOnly: false }))).toEqual([
      ['Starters', ['Paneer Tikka']],
    ]);
    expect(filterMenu(MENU, { query: 'biryani', vegOnly: false })).toEqual([]);
  });

  it('veg only leaves out non-veg and egg dishes and empty categories', () => {
    expect(names(filterMenu(MENU, { query: '', vegOnly: true }))).toEqual([
      ['Starters', ['Paneer Tikka']],
    ]);
  });
});
