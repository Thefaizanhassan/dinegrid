import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

/** Schema-level checks on the database produced by applying every committed migration. */

async function columns(table: string) {
  const { results } = await env.DB.prepare(`PRAGMA table_info(${table})`).all<{
    name: string;
    type: string;
    notnull: number;
    pk: number;
  }>();
  return Object.fromEntries(
    results.map((c) => [c.name, { type: c.type, notNull: c.notnull === 1, pk: c.pk === 1 }]),
  );
}

describe('migrations', () => {
  it('are recorded in d1_migrations, the table Wrangler also uses', async () => {
    const { results } = await env.DB.prepare('SELECT name FROM d1_migrations ORDER BY id').all<{
      name: string;
    }>();
    expect(results.map((r) => r.name)).toEqual(env.TEST_MIGRATIONS.map((m) => m.name));
    expect(results[0]?.name).toBe('0000_init.sql');
  });

  it('create the tenants table', async () => {
    expect(await columns('tenants')).toEqual({
      id: { type: 'TEXT', notNull: true, pk: true },
      slug: { type: 'TEXT', notNull: true, pk: false },
      name: { type: 'TEXT', notNull: true, pk: false },
      status: { type: 'TEXT', notNull: true, pk: false },
      currency: { type: 'TEXT', notNull: true, pk: false },
      timezone: { type: 'TEXT', notNull: true, pk: false },
      created_at: { type: 'INTEGER', notNull: true, pk: false },
      updated_at: { type: 'INTEGER', notNull: true, pk: false },
    });
  });

  it('create the users table', async () => {
    expect(await columns('users')).toEqual({
      id: { type: 'TEXT', notNull: true, pk: true },
      email: { type: 'TEXT', notNull: true, pk: false },
      phone_e164: { type: 'TEXT', notNull: false, pk: false },
      password_hash: { type: 'TEXT', notNull: false, pk: false },
      display_name: { type: 'TEXT', notNull: true, pk: false },
      platform_role: { type: 'TEXT', notNull: false, pk: false },
      status: { type: 'TEXT', notNull: true, pk: false },
      created_at: { type: 'INTEGER', notNull: true, pk: false },
      updated_at: { type: 'INTEGER', notNull: true, pk: false },
    });
  });

  it('create unique indexes on tenants.slug and users.email', async () => {
    const { results } = await env.DB.prepare(
      `SELECT name FROM sqlite_schema WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
    ).all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual(
      expect.arrayContaining(['tenants_slug_unique', 'users_email_unique']),
    );
  });

  it('create floors, dining tables and QR codes (0008)', async () => {
    expect(Object.keys(await columns('floors')).sort()).toEqual(
      [
        'archived_at',
        'branch_id',
        'created_at',
        'id',
        'name',
        'sort_order',
        'status',
        'tenant_id',
        'updated_at',
      ].sort(),
    );
    expect(Object.keys(await columns('dining_tables')).sort()).toEqual(
      [
        'archived_at',
        'branch_id',
        'code',
        'created_at',
        'floor_id',
        'id',
        'seats',
        'sort_order',
        'status',
        'tenant_id',
        'updated_at',
      ].sort(),
    );
    expect(Object.keys(await columns('qr_codes')).sort()).toEqual(
      ['branch_id', 'created_at', 'id', 'revoked_at', 'table_id', 'tenant_id', 'token'].sort(),
    );
    const { results } = await env.DB.prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'qr_codes'",
    ).all<{ name: string; sql: string | null }>();
    const active = results.find((r) => r.sql?.includes('revoked_at'));
    expect(active?.sql).toMatch(/UNIQUE INDEX/);
    expect(active?.sql).toMatch(/WHERE "?revoked_at"? IS NULL/i);
  });

  it('create table assignments with one active waiter per table (0009)', async () => {
    expect(Object.keys(await columns('table_assignments')).sort()).toEqual(
      [
        'assigned_at',
        'assigned_by_user_id',
        'branch_id',
        'handover_from_id',
        'id',
        'note',
        'release_reason',
        'released_at',
        'released_by_user_id',
        'table_id',
        'tenant_id',
        'waiter_membership_id',
      ].sort(),
    );
    const index = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE name = 'table_assignments_active_table_unique'",
    ).first<{ sql: string }>();
    expect(index?.sql).toMatch(/UNIQUE INDEX/);
    expect(index?.sql).toMatch(/WHERE "?released_at"? IS NULL/i);
  });

  it('run with foreign key enforcement on', async () => {
    const row = await env.DB.prepare('PRAGMA foreign_keys').first<{ foreign_keys: number }>();
    expect(row?.foreign_keys).toBe(1);
  });
});
