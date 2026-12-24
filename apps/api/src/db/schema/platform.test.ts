import { isValidSlug } from '@dinegrid/shared';
import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { tenantRow, userRow } from '../../../test/helpers/factories';
import { createDb } from '../client';
import { constraintViolation, isUniqueViolation } from '../errors';
import { tenants, users } from './platform';

const db = createDb(env.DB);

/** Runs an insert expected to fail and returns the parsed constraint violation. */
async function violation(insert: () => Promise<unknown>) {
  try {
    await insert();
  } catch (error) {
    return constraintViolation(error);
  }
  throw new Error('expected the insert to fail');
}

describe('tenants', () => {
  it('round-trips a row and applies column defaults', async () => {
    const row = tenantRow({ slug: 'roundtrip-cafe', name: 'Spice Garden' });
    await db.insert(tenants).values(row);

    const stored = await db.select().from(tenants).where(eq(tenants.id, row.id)).get();
    expect(stored).toEqual({
      ...row,
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      clearedAt: null,
    });
  });

  it('rejects a duplicate slug', async () => {
    await db.insert(tenants).values(tenantRow({ slug: 'dup-slug' }));
    const err = await violation(() => db.insert(tenants).values(tenantRow({ slug: 'dup-slug' })));
    expect(err).toEqual({ kind: 'unique', target: 'tenants.slug' });
  });

  // The database must accept exactly the slugs the application's isValidSlug() accepts,
  // so a validation gap in code can never store a slug the rest of the system rejects.
  it.each([
    'abc',
    'spice-garden',
    'a1-b2-c3',
    'x'.repeat(63),
    'ab',
    'x'.repeat(64),
    'Spice',
    'spice_garden',
    '-spice',
    'spice-',
    'spice--garden',
    'spice garden',
    'café',
    'a*b',
    'a[b]c',
  ])('slug %j: database agrees with isValidSlug()', async (slug) => {
    const result = await db
      .insert(tenants)
      .values(tenantRow({ slug }))
      .then(() => 'stored' as const)
      .catch((error: unknown) => constraintViolation(error));

    if (isValidSlug(slug)) {
      expect(result).toBe('stored');
    } else {
      expect(result).toEqual({ kind: 'check', target: 'tenants_slug_check' });
    }
  });

  it.each([
    ['status', { status: 'deleted' }, 'tenants_status_check'],
    ['currency', { currency: 'USD' }, 'tenants_currency_check'],
    ['blank name', { name: '   ' }, 'tenants_name_check'],
    ['long name', { name: 'x'.repeat(121) }, 'tenants_name_check'],
    ['updated before created', { createdAt: 2_000, updatedAt: 1_000 }, 'tenants_timestamps_check'],
  ] as const)('rejects invalid %s', async (_label, overrides, constraint) => {
    const err = await violation(() =>
      // Deliberately bypasses TypeScript's enum types to prove the database also refuses.
      db.insert(tenants).values(tenantRow(overrides as never)),
    );
    expect(err).toEqual({ kind: 'check', target: constraint });
  });
});

describe('users', () => {
  it('round-trips a row; password and phone are optional', async () => {
    const row = userRow({ email: 'owner@spicegarden.in' });
    await db.insert(users).values(row);

    const stored = await db.select().from(users).where(eq(users.id, row.id)).get();
    expect(stored).toEqual({ ...row, phoneE164: null, passwordHash: null, platformRole: null });
  });

  it('stores a super admin and a valid phone', async () => {
    const row = userRow({ platformRole: 'super_admin', phoneE164: '+919876543210' });
    await expect(db.insert(users).values(row)).resolves.toBeDefined();
  });

  it('rejects a duplicate email', async () => {
    await db.insert(users).values(userRow({ email: 'dup@example.com' }));
    try {
      await db.insert(users).values(userRow({ email: 'dup@example.com' }));
      expect.unreachable();
    } catch (error) {
      expect(isUniqueViolation(error, 'users.email')).toBe(true);
      expect(isUniqueViolation(error, 'tenants.slug')).toBe(false);
    }
  });

  it.each([
    ['mixed-case email', { email: 'Owner@Example.com' }, 'users_email_check'],
    ['email without @', { email: 'not-an-email' }, 'users_email_check'],
    ['phone without +', { phoneE164: '919876543210' }, 'users_phone_check'],
    ['phone with letters', { phoneE164: '+91987654321a' }, 'users_phone_check'],
    ['phone with leading 0', { phoneE164: '+0919876543' }, 'users_phone_check'],
    ['too-long phone', { phoneE164: '+1234567890123456' }, 'users_phone_check'],
    ['blank display name', { displayName: ' ' }, 'users_display_name_check'],
    ['platform role', { platformRole: 'owner' }, 'users_platform_role_check'],
    ['status', { status: 'banned' }, 'users_status_check'],
  ] as const)('rejects invalid %s', async (_label, overrides, constraint) => {
    const err = await violation(() => db.insert(users).values(userRow(overrides as never)));
    expect(err).toEqual({ kind: 'check', target: constraint });
  });
});

describe('batch atomicity', () => {
  // The whole design relies on this (docs/architecture.md §4): a D1 batch either commits
  // every statement or none.
  it('rolls back every statement when one fails', async () => {
    const tenant = tenantRow();
    const existing = userRow();
    await db.insert(users).values(existing);

    const failingBatch = db.batch([
      db.insert(tenants).values(tenant),
      db.insert(users).values(userRow({ email: existing.email })), // duplicate → fails
    ]);
    await expect(failingBatch).rejects.toThrow();

    const leftover = await db.select().from(tenants).where(eq(tenants.id, tenant.id)).get();
    expect(leftover).toBeUndefined();
  });

  it('commits every statement when all succeed', async () => {
    const tenant = tenantRow();
    const user = userRow();
    await db.batch([db.insert(tenants).values(tenant), db.insert(users).values(user)]);

    expect(await db.select().from(tenants).where(eq(tenants.id, tenant.id)).get()).toBeDefined();
    expect(await db.select().from(users).where(eq(users.id, user.id)).get()).toBeDefined();
  });
});
