import { describe, expect, it } from 'vitest';
import { isReservedSlug, isValidSlug, RESERVED_SLUGS, slugify } from './platform';
import { registerRestaurantSchema, slugSchema } from './registration';

const valid = {
  restaurantName: '  Spice Garden ',
  slug: 'Spice-Garden',
  ownerName: ' Asha Rao ',
  email: ' Owner@SpiceGarden.in ',
  password: 'a long enough password',
};

describe('slugify', () => {
  it.each([
    ['Spice Garden', 'spice-garden'],
    ['Café Spice & Grill', 'cafe-spice-grill'],
    ['  --The  Dosa   Place--  ', 'the-dosa-place'],
    ["Ammi's Kitchen #2", 'ammi-s-kitchen-2'],
    ['A', ''],
    ['मसाला घर', ''],
  ])('%j → %j', (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it('always returns a valid slug or an empty string', () => {
    const names = [
      'x'.repeat(100),
      `${'ab-'.repeat(30)}c`,
      `${'a'.repeat(62)} b`,
      '---',
      'Ünïcödé',
    ];
    for (const name of names) {
      const slug = slugify(name);
      expect(slug === '' || isValidSlug(slug), `${name} → ${slug}`).toBe(true);
    }
  });
});

describe('reserved slugs', () => {
  it('are all valid slugs (so the reservation is meaningful)', () => {
    for (const slug of RESERVED_SLUGS) expect(isValidSlug(slug)).toBe(true);
  });

  it('are rejected by slugSchema', () => {
    expect(isReservedSlug('admin')).toBe(true);
    const result = slugSchema.safeParse('Admin');
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('This address is reserved');
  });
});

describe('registerRestaurantSchema', () => {
  it('normalises names, slug and email', () => {
    expect(registerRestaurantSchema.parse(valid)).toEqual({
      restaurantName: 'Spice Garden',
      slug: 'spice-garden',
      ownerName: 'Asha Rao',
      email: 'owner@spicegarden.in',
      password: 'a long enough password',
    });
  });

  it('accepts an optional phone and Turnstile token', () => {
    const parsed = registerRestaurantSchema.parse({
      ...valid,
      phone: '+919876543210',
      turnstileToken: 'token',
    });
    expect(parsed.phone).toBe('+919876543210');
    expect(parsed.turnstileToken).toBe('token');
  });

  it('rejects unknown fields (no tenantId, status or role can be smuggled in)', () => {
    const result = registerRestaurantSchema.safeParse({ ...valid, status: 'active' });
    expect(result.success).toBe(false);
  });

  it.each([
    ['restaurantName', ''],
    ['restaurantName', 'x'.repeat(121)],
    ['slug', 'ab'],
    ['slug', 'bad--slug'],
    ['ownerName', '   '],
    ['email', 'not-an-email'],
    ['password', 'short'],
    ['phone', '9876543210'],
    ['turnstileToken', 'x'.repeat(2049)],
  ])('rejects an invalid %s', (field, value) => {
    const result = registerRestaurantSchema.safeParse({ ...valid, [field]: value });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path.join('.'))).toContain(field);
  });
});
