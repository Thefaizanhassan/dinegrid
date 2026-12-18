import { describe, expect, it } from 'vitest';
import { constraintViolation, isUniqueViolation } from './errors';

const d1 = (detail: string) => new Error(`D1_ERROR: ${detail}: SQLITE_CONSTRAINT`);

describe('constraintViolation', () => {
  it.each([
    ['UNIQUE constraint failed: tenants.slug', { kind: 'unique', target: 'tenants.slug' }],
    [
      'CHECK constraint failed: users_status_check',
      { kind: 'check', target: 'users_status_check' },
    ],
    ['NOT NULL constraint failed: users.email', { kind: 'not_null', target: 'users.email' }],
    ['PRIMARY KEY constraint failed: users.id', { kind: 'primary_key', target: 'users.id' }],
    ['FOREIGN KEY constraint failed', { kind: 'foreign_key', target: '' }],
  ])('parses %s', (detail, expected) => {
    expect(constraintViolation(d1(detail))).toEqual(expected);
  });

  it('finds the violation in a wrapped cause (as Drizzle reports it)', () => {
    const wrapped = new Error('Failed query: insert into ...', {
      cause: d1('UNIQUE constraint failed: users.email'),
    });
    expect(constraintViolation(wrapped)).toEqual({ kind: 'unique', target: 'users.email' });
  });

  it('returns null for other errors and non-errors', () => {
    expect(constraintViolation(new Error('D1_ERROR: no such table: x'))).toBeNull();
    expect(constraintViolation('UNIQUE constraint failed: a.b')).toBeNull();
    expect(constraintViolation(undefined)).toBeNull();
  });
});

describe('isUniqueViolation', () => {
  it('matches one column of a composite unique constraint', () => {
    const err = d1('UNIQUE constraint failed: branches.tenant_id, branches.code');
    expect(isUniqueViolation(err, 'branches.code')).toBe(true);
    expect(isUniqueViolation(err, 'branches.name')).toBe(false);
  });

  it('is false for other constraint kinds', () => {
    expect(isUniqueViolation(d1('CHECK constraint failed: users.email'), 'users.email')).toBe(
      false,
    );
  });
});
