import { defaultDesign, type OutletMenuDto, type PublicTableDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { designFromHash, isPreview } from './preview';
import { sampleBasket } from './sample';
import { designOf, designStyle, pageColour, schemeOf } from './theme';
import { TEMPLATE_VIEWS, cartLabel } from './index';

const restaurant: PublicTableDto['restaurant'] = {
  name: 'Spice Route',
  slug: 'spice-route',
  logoUrl: null,
  bannerUrl: null,
  primaryColor: '#B4471F',
  accentColor: '#1F6F5C',
  fontFamily: 'system',
  themeMode: 'system',
  promoMessage: null,
  design: null,
};

describe('guest templates', () => {
  it('has a view for every template', () => {
    expect(Object.keys(TEMPLATE_VIEWS).sort()).toEqual(
      ['classic', 'neon-chaat', 'thali-royale', 'ticket-counter'].sort(),
    );
  });

  it('keeps Classic as it was when nothing is published', () => {
    const d = designOf(restaurant, null);
    expect(d).toEqual(defaultDesign());
    expect(schemeOf(d, restaurant)).toBe('system');
    const style = designStyle(d, restaurant) as Record<string, string>;
    expect(style['--guest-primary']).toBe('#B4471F');
    // Classic leaves the light/dark colours to the stylesheet.
    expect(style['--guest-bg']).toBeUndefined();
    expect(pageColour(d, restaurant)).toBeNull();
  });

  it('applies a template palette with the owner changes on top', () => {
    const d = designOf(
      {
        ...restaurant,
        design: { ...defaultDesign('neon-chaat'), colours: { primary: '#3DDCFF' } },
      },
      null,
    );
    expect(schemeOf(d, restaurant)).toBe('dark');
    const style = designStyle(d, restaurant) as Record<string, string>;
    expect(style['--guest-bg']).toBe('#0D0D10');
    expect(style['--guest-primary']).toBe('#3DDCFF');
    expect(style['--guest-font-display']).toContain('Syne');
    expect(pageColour(d, restaurant)).toBe('#0D0D10');
  });

  it('picks readable text for the accent, light or dark (D-213)', () => {
    const goldBrand = { ...restaurant, accentColor: '#E0A526' };
    const gold = designStyle(designOf(goldBrand, null), goldBrand) as Record<string, string>;
    expect(gold['--guest-on-accent']).toBe('#111111');
    const green = designStyle(designOf(restaurant, null), restaurant) as Record<string, string>;
    expect(green['--guest-on-accent']).toBe('#FFFFFF');
  });

  it('reads the preview design from the address', () => {
    expect(isPreview('?preview&basket')).toBe(true);
    expect(isPreview('?x=1')).toBe(false);
    const hash = `#design=${encodeURIComponent(JSON.stringify({ templateId: 'thali-royale' }))}`;
    expect(designFromHash(hash)?.templateId).toBe('thali-royale');
    expect(designFromHash('#design=%7Bbroken')).toBeNull();
    expect(designFromHash('')).toBeNull();
  });

  it('labels the basket bar the same in every template', () => {
    expect(cartLabel(2, '₹462')).toBe('View order · 2 items · ₹462');
    expect(cartLabel(1, '')).toBe('View order · 1 item');
  });

  it('samples only dishes that can be ordered as they are', () => {
    const item = (id: string, extra: object = {}) => ({
      id,
      name: id,
      description: null,
      foodType: 'veg' as const,
      taxRateBps: 500,
      imageUrl: null,
      availability: 'available' as const,
      variants: [{ id: `${id}-v`, name: 'Regular', priceMinor: 100 }],
      addonGroups: [],
      ...extra,
    });
    const menu = {
      categories: [
        {
          id: 'c',
          name: 'C',
          description: null,
          items: [
            item('sold', { availability: 'sold_out' }),
            item('needs', { addonGroups: [{ minSelect: 1 }] }),
            item('a'),
            item('b'),
            item('c'),
          ],
        },
      ],
    } as unknown as OutletMenuDto;
    expect(sampleBasket(menu).map((l) => l.itemId)).toEqual(['a', 'b']);
  });
});
