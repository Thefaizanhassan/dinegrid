import { describe, expect, it } from 'vitest';
import { slugify } from './slug';

describe('slugify', () => {
  it('makes an address from a name', () => {
    expect(slugify('Masala House')).toBe('masala-house');
    expect(slugify('  Crème & Café Zahra! ')).toBe('creme-cafe-zahra');
    expect(slugify('ढाबा')).toBe('');
    expect(slugify('a'.repeat(60))).toHaveLength(40);
  });
});
