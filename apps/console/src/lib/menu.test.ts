import { describe, expect, it } from 'vitest';
import {
  bpsToPercent,
  dropIndex,
  inOrder,
  move,
  moved,
  outletSummary,
  percentToBps,
  priceSummary,
  selectionRule,
} from './menu';

describe('GST rate text', () => {
  it('turns per cent text into basis points without floating point', () => {
    expect(percentToBps('5')).toBe(500);
    expect(percentToBps(' 18 ')).toBe(1800);
    expect(percentToBps('5.25')).toBe(525);
    expect(percentToBps('12.5')).toBe(1250);
    expect(percentToBps('0')).toBe(0);
    expect(percentToBps('0.07')).toBe(7);
  });

  it.each(['', '5%', '-5', '5.123', 'five', '1e2', '5,5'])('rejects %j', (value) => {
    expect(percentToBps(value)).toBeNull();
  });

  it('shows basis points as short per cent text and round-trips', () => {
    expect(bpsToPercent(500)).toBe('5');
    expect(bpsToPercent(525)).toBe('5.25');
    expect(bpsToPercent(1850)).toBe('18.5');
    expect(bpsToPercent(0)).toBe('0');
    for (const bps of [0, 25, 500, 1225, 4000]) expect(percentToBps(bpsToPercent(bps))).toBe(bps);
  });
});

describe('priceSummary', () => {
  it('lists variants, and shows a lone Regular price on its own', () => {
    expect(priceSummary([{ name: 'Regular', priceMinor: 15000 }])).toBe('₹150.00');
    expect(priceSummary([{ name: 'Large', priceMinor: 15000 }])).toBe('Large ₹150.00');
    expect(
      priceSummary([
        { name: 'Half', priceMinor: 18000 },
        { name: 'Full', priceMinor: 32050 },
      ]),
    ).toBe('Half ₹180.00 · Full ₹320.50');
  });
});

describe('move', () => {
  it('swaps neighbours and ignores moves off the ends', () => {
    expect(move(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(move(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b']);
    const list = ['a', 'b'];
    expect(move(list, 0, -1)).toBe(list);
    expect(move(list, 1, 1)).toBe(list);
  });
});

describe('outletSummary', () => {
  it('counts outlets per state', () => {
    expect(outletSummary([])).toBe('');
    expect(outletSummary([{ availability: 'sold_out' }])).toBe('Sold out in 1 outlet');
    expect(
      outletSummary([
        { availability: 'hidden' },
        { availability: 'sold_out' },
        { availability: 'hidden' },
      ]),
    ).toBe('Sold out in 1 outlet · Not sold in 2 outlets');
  });
});

describe('selectionRule', () => {
  it('describes the choice', () => {
    expect(selectionRule(0, 1)).toBe('Optional, up to 1');
    expect(selectionRule(1, 1)).toBe('Pick exactly 1');
    expect(selectionRule(1, 3)).toBe('Pick 1 to 3');
  });
});

describe('arranging categories (D-246)', () => {
  const list = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const ids = (l: { id: string }[]) => l.map((x) => x.id).join('');

  it('moves one entry anywhere in the list', () => {
    expect(ids(moved(list, 3, 0))).toBe('dabc');
    expect(ids(moved(list, 0, 2))).toBe('bcad');
    expect(ids(moved(list, 1, 9))).toBe('acdb');
    expect(ids(list)).toBe('abcd');
  });

  it('shows the arranged order; an entry added meanwhile goes last', () => {
    expect(ids(inOrder(list, ['d', 'b', 'a']))).toBe('dbac');
    expect(ids(inOrder(list, []))).toBe('abcd');
  });

  it('works out where a dragged row lands', () => {
    const middles = [20, 60, 100, 140];
    expect(dropIndex(middles, 3, 15)).toBe(0);
    expect(dropIndex(middles, 3, 70)).toBe(2);
    expect(dropIndex(middles, 0, 500)).toBe(3);
    expect(dropIndex(middles, 1, 60)).toBe(1);
  });
});
