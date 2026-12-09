import { describe, expect, it } from 'vitest';
import { isValidSlug } from './platform';

describe('isValidSlug', () => {
  it.each(['spice-garden', 'abc', 'cafe-24x7', 'a1-b2-c3', 'x'.repeat(63)])(
    'accepts %s',
    (slug) => {
      expect(isValidSlug(slug)).toBe(true);
    },
  );

  it.each([
    'ab',
    'x'.repeat(64),
    'Spice',
    'spice_garden',
    '-spice',
    'spice-',
    'spice--garden',
    'spice garden',
    'café',
  ])('rejects %s', (slug) => {
    expect(isValidSlug(slug)).toBe(false);
  });
});
