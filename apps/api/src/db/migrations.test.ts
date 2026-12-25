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
      cleared_at: { type: 'INTEGER', notNull: false, pk: false },
    });
  });

  it('mark an outlet whose deletion has begun (D-251)', async () => {
    expect((await columns('branches')).deletion_started_at).toEqual({
      type: 'INTEGER',
      notNull: false,
      pk: false,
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
      email_verified_at: { type: 'INTEGER', notNull: false, pk: false },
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
        'arranged_at',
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
        'pos_x',
        'pos_y',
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

  it('create the menu catalogue and rebuild media_assets for item photos (0010)', async () => {
    const { results } = await env.DB.prepare(
      `SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name`,
    ).all<{ name: string }>();
    const names = results.map((r) => r.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'menu_categories',
        'menu_items',
        'menu_item_variants',
        'addon_groups',
        'addon_options',
        'menu_item_addon_groups',
        'menu_item_outlets',
      ]),
    );
    // The rebuild leaves no temporary table or index behind.
    expect(names.filter((n) => n.startsWith('__'))).toEqual([]);
    const tmp = await env.DB.prepare(
      `SELECT count(*) AS n FROM sqlite_schema WHERE name LIKE '__tmp%' OR name LIKE '__new%'`,
    ).first<{ n: number }>();
    expect(tmp?.n).toBe(0);
    // Profiles still point at media_assets (renaming rewrote the foreign keys).
    const { results: fks } = await env.DB.prepare('PRAGMA foreign_key_list(tenant_profiles)').all<{
      table: string;
    }>();
    expect(new Set(fks.map((f) => f.table))).toEqual(new Set(['media_assets', 'tenants']));
    const { results: mediaIndexes } = await env.DB.prepare(
      `SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'media_assets' AND sql IS NOT NULL ORDER BY name`,
    ).all<{ name: string }>();
    expect(mediaIndexes.map((i) => i.name)).toEqual([
      'media_assets_id_tenant_unique',
      'media_assets_r2_key_unique',
      'media_assets_tenant_idx',
    ]);
    const media = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE name = 'media_assets'",
    ).first<{ sql: string }>();
    expect(media?.sql).toMatch(/'menu_item'/);
  });

  it('create dining and guest sessions with one open sitting per table (0011)', async () => {
    expect(Object.keys(await columns('dining_sessions')).sort()).toEqual(
      [
        'branch_id',
        'close_reason',
        'closed_at',
        'closed_by_user_id',
        'customer_name',
        'customer_phone',
        'id',
        'last_activity_at',
        'opened_at',
        'status',
        'table_id',
        'tenant_id',
        'waiter_membership_id',
      ].sort(),
    );
    expect(Object.keys(await columns('guest_sessions')).sort()).toEqual(
      [
        'created_at',
        'dining_session_id',
        'display_name',
        'end_reason',
        'ended_at',
        'expires_at',
        'guest_number',
        'id',
        'customer_id',
        'last_seen_at',
        'tenant_id',
        'token_hash',
      ].sort(),
    );
    const open = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE name = 'dining_sessions_open_table_unique'",
    ).first<{ sql: string }>();
    expect(open?.sql).toMatch(/UNIQUE INDEX/);
    expect(open?.sql).toMatch(/WHERE "?status"? = 'open'/i);
    const { results: fks } = await env.DB.prepare('PRAGMA foreign_key_list(guest_sessions)').all<{
      table: string;
    }>();
    expect(new Set(fks.map((f) => f.table))).toEqual(
      new Set(['dining_sessions', 'tenants', 'customers']),
    );
  });

  it('create customers and one-time code challenges, and rebuild guest_sessions (0012)', async () => {
    expect(Object.keys(await columns('customers')).sort()).toEqual(
      // `name` came with 0026, `prefers_veg` with 0027.
      // The rest of the staff's side (consent, note, points) with 0039.
      [
        ...['created_at', 'id', 'last_verified_at', 'name', 'phone', 'prefers_veg', 'tenant_id'],
        ...['marketing_at', 'marketing_opt_in', 'note', 'points', 'verified'],
      ].sort(),
    );
    expect(Object.keys(await columns('otp_challenges')).sort()).toEqual(
      [
        'attempts',
        'code_hash',
        'consumed_at',
        'created_at',
        'expires_at',
        'guest_session_id',
        'id',
        'phone',
        'provider',
        'purpose',
        'tenant_id',
      ].sort(),
    );
    const unique = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE name = 'customers_tenant_phone_unique'",
    ).first<{ sql: string }>();
    expect(unique?.sql).toMatch(/UNIQUE INDEX/);
    const { results: fks } = await env.DB.prepare('PRAGMA foreign_key_list(otp_challenges)').all<{
      table: string;
    }>();
    expect(new Set(fks.map((f) => f.table))).toEqual(new Set(['guest_sessions', 'tenants']));
  });

  it('create orders, their lines and add-ons, and idempotency keys (0013)', async () => {
    expect(Object.keys(await columns('orders')).sort()).toEqual(
      [
        'auto_confirmed', // added by 0015
        'branch_id',
        'decided_at',
        'decided_by_user_id',
        'dining_session_id',
        'guest_name',
        'guest_number',
        'guest_session_id',
        'id',
        'note',
        'number',
        'placed_at',
        'reject_reason',
        'status',
        'subtotal_minor',
        'table_id',
        'taken_by_user_id', // added by 0018
        'tax_inclusive',
        'tax_minor',
        'tenant_id',
        'total_minor',
        'version',
        // added by 0028 (platform orders)
        'source',
        'fulfilment',
        'capture',
        'platform_name',
        'external_order_id',
        'integration_id',
        'customer_name',
        'customer_phone',
        'payment_status',
        'payment_method',
        'discount_minor',
        'delivery_charge_minor',
        'packaging_charge_minor',
        'staff_note',
        'cancelled_at',
        'cancel_reason',
      ].sort(),
    );
    for (const table of ['order_items', 'order_item_addons', 'idempotency_keys']) {
      expect(Object.keys(await columns(table)).length).toBeGreaterThan(5);
    }
    const fkTables = async (table: string) => {
      const { results } = await env.DB.prepare(`PRAGMA foreign_key_list(${table})`).all<{
        table: string;
      }>();
      return new Set(results.map((f) => f.table));
    };
    expect(await fkTables('orders')).toEqual(
      new Set(['dining_sessions', 'guest_sessions', 'tenants', 'users']),
    );
    expect(await fkTables('order_items')).toEqual(
      new Set(['orders', 'menu_items', 'menu_item_variants', 'tenants']),
    );
    expect(await fkTables('order_item_addons')).toEqual(
      new Set(['order_items', 'addon_options', 'tenants']),
    );
    const numbers = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE name = 'orders_branch_number_unique'",
    ).first<{ sql: string }>();
    expect(numbers?.sql).toMatch(/UNIQUE INDEX/);
  });

  it('create the outbox (0014)', async () => {
    expect(Object.keys(await columns('outbox_events')).sort()).toEqual(
      [
        'attempts',
        'branch_id',
        'created_at',
        'data',
        'delivered_at',
        'dining_session_id',
        'entity_id',
        'entity_type',
        'failed_at',
        'id',
        'last_error',
        'next_attempt_at',
        'tenant_id',
        'type',
      ].sort(),
    );
    const due = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE name = 'outbox_events_due_idx'",
    ).first<{ sql: string }>();
    expect(due?.sql).toMatch(/WHERE "delivered_at" IS NULL AND "failed_at" IS NULL/);
  });

  it('create branch settings and rebuild orders for automatic confirmation (0015)', async () => {
    expect(Object.keys(await columns('branch_settings')).sort()).toEqual(
      [
        'auto_assign_waiters',
        'branch_id',
        'latitude_e6',
        'location_ordering',
        'longitude_e6',
        'order_confirmation',
        'order_radius_m',
        'staff_alerts',
        'tenant_id',
        'updated_at',
        'updated_by_user_id',
        'upi_qr_on_bills',
      ].sort(),
    );
    expect(await columns('orders')).toHaveProperty('auto_confirmed', {
      type: 'INTEGER',
      notNull: true,
      pk: false,
    });
    const fk = async (table: string) =>
      (
        await env.DB.prepare(`SELECT "table" FROM pragma_foreign_key_list('${table}')`).all<{
          table: string;
        }>()
      ).results.map((r) => r.table);
    expect(await fk('order_items')).toContain('orders');
    expect(await fk('order_item_addons')).toContain('order_items');
    expect(await fk('branch_settings')).toEqual(expect.arrayContaining(['branches', 'users']));
    // No leftover __new_ tables or __tmp_ indexes.
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_schema WHERE name LIKE '\\_\\_%' ESCAPE '\\'",
    ).all<{ name: string }>();
    expect(results).toEqual([]);
    for (const index of [
      'orders_branch_number_unique',
      'orders_id_tenant_unique',
      'order_items_id_tenant_unique',
      'order_item_addons_option_unique',
    ]) {
      const row = await env.DB.prepare('SELECT name FROM sqlite_schema WHERE name = ?')
        .bind(index)
        .first();
      expect(row).not.toBeNull();
    }
  });

  it('create kitchen stations, routes and items, and allow the kitchen event (0016)', async () => {
    expect(Object.keys(await columns('kitchen_stations')).sort()).toEqual(
      [
        'archived_at',
        'branch_id',
        'created_at',
        'id',
        'is_default',
        'name',
        'status',
        'tenant_id',
        'updated_at',
      ].sort(),
    );
    expect(Object.keys(await columns('menu_item_stations')).sort()).toEqual(
      ['branch_id', 'menu_item_id', 'station_id', 'tenant_id', 'updated_at'].sort(),
    );
    expect(await columns('kitchen_items')).toMatchObject({
      order_item_id: { type: 'TEXT', notNull: true, pk: true },
      station_id: { type: 'TEXT', notNull: false, pk: false },
      status: { type: 'TEXT', notNull: true, pk: false },
    });
    const fks = (
      await env.DB.prepare(
        'SELECT DISTINCT "table" FROM pragma_foreign_key_list(\'kitchen_items\') ORDER BY 1',
      ).all<{ table: string }>()
    ).results.map((r) => r.table);
    expect(fks).toEqual(['kitchen_stations', 'order_items', 'orders', 'tenants', 'users']);
    for (const index of [
      'orders_id_branch_tenant_unique',
      'kitchen_stations_branch_name_unique',
      'kitchen_stations_branch_default_unique',
      'kitchen_items_branch_status_idx',
      'outbox_events_due_idx',
    ]) {
      const row = await env.DB.prepare('SELECT name FROM sqlite_schema WHERE name = ?')
        .bind(index)
        .first();
      expect(row).not.toBeNull();
    }
    const outbox = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE name = 'outbox_events'",
    ).first<{ sql: string }>();
    expect(outbox?.sql).toContain("'order.kitchen_updated'");
  });

  it('create assistance requests and allow their events (0017)', async () => {
    expect(Object.keys(await columns('assistance_requests')).sort()).toEqual(
      [
        'acknowledged_at',
        'acknowledged_by_user_id',
        'branch_id',
        'closed_at',
        'closed_by_user_id',
        'created_at',
        'dining_session_id',
        'guest_session_id',
        'id',
        'kind',
        'status',
        'table_id',
        'tenant_id',
        'updated_at',
        'version',
      ].sort(),
    );
    const fks = (
      await env.DB.prepare(
        'SELECT DISTINCT "table" FROM pragma_foreign_key_list(\'assistance_requests\') ORDER BY 1',
      ).all<{ table: string }>()
    ).results.map((r) => r.table);
    expect(fks).toEqual(['dining_sessions', 'guest_sessions', 'tenants', 'users']);
    const open = await env.DB.prepare(
      "SELECT sql FROM sqlite_schema WHERE name = 'assistance_requests_open_unique'",
    ).first<{ sql: string }>();
    expect(open?.sql).toMatch(/WHERE .*'open'.*'acknowledged'/s);
    const outbox = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE name = 'outbox_events'",
    ).first<{ sql: string }>();
    for (const value of ["'assistance.requested'", "'table.updated'", "'assistance_request'"]) {
      expect(outbox?.sql).toContain(value);
    }
    const due = await env.DB.prepare(
      "SELECT name FROM sqlite_schema WHERE name = 'outbox_events_due_idx'",
    ).first();
    expect(due).not.toBeNull();
  });

  it('create duty, notifications and their preferences (0025)', async () => {
    expect(Object.keys(await columns('staff_duty')).sort()).toEqual(
      ['branch_id', 'membership_id', 'set_by_user_id', 'since', 'tenant_id'].sort(),
    );
    expect(Object.keys(await columns('staff_notifications')).sort()).toEqual(
      [
        'branch_id',
        'created_at',
        'data',
        'dedupe_key',
        'entity_id',
        'entity_type',
        'id',
        'kind',
        'read_at',
        'recipient_membership_id',
        'tenant_id',
      ].sort(),
    );
    expect(Object.keys(await columns('staff_notification_prefs')).sort()).toEqual(
      ['membership_id', 'muted', 'tenant_id', 'updated_at'].sort(),
    );
    const dedupe = await env.DB.prepare(
      "SELECT sql FROM sqlite_schema WHERE name = 'staff_notifications_dedupe_unique'",
    ).first<{ sql: string }>();
    expect(dedupe?.sql).toContain('UNIQUE');
  });

  it("keep a customer's name and index their visits and orders (0026)", async () => {
    expect((await columns('customers')).name).toBeDefined();
    for (const name of ['guest_sessions_customer_idx', 'orders_guest_idx']) {
      const row = await env.DB.prepare('SELECT name FROM sqlite_schema WHERE name = ?')
        .bind(name)
        .first<{ name: string }>();
      expect(row?.name).toBe(name);
    }
  });

  it("keep the customer's veg-only setting, off for existing customers (0027)", async () => {
    expect((await columns('customers')).prefers_veg).toMatchObject({
      type: 'INTEGER',
      notNull: true,
    });
    const { results } = await env.DB.prepare('PRAGMA table_info(customers)').all<{
      name: string;
      dflt_value: string | null;
    }>();
    expect(results.find((c) => c.name === 'prefers_veg')?.dflt_value).toBe('false');
  });

  it('add customers’ consent (off) and points, and loyalty to two plans (0039)', async () => {
    const { results } = await env.DB.prepare('PRAGMA table_info(customers)').all<{
      name: string;
      dflt_value: string | null;
    }>();
    const defaultOf = (name: string) => results.find((c) => c.name === name)?.dflt_value;
    expect(defaultOf('marketing_opt_in')).toBe('false');
    expect(defaultOf('verified')).toBe('true');
    expect(defaultOf('points')).toBe('0');
    const plans = await env.DB.prepare(
      `SELECT code FROM subscription_plans, json_each(features) WHERE value = 'loyalty' ORDER BY code`,
    ).all<{ code: string }>();
    expect(plans.results.map((p) => p.code)).toEqual(['enterprise', 'professional']);
  });

  it('allow one open shift per person, and keep attendance and costs in order (0040)', async () => {
    const index = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE name = 'staff_shifts_open_unique'",
    ).first<{ sql: string }>();
    expect(index?.sql).toMatch(/UNIQUE INDEX.*WHERE ended_at IS NULL/s);
    const table = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE name = 'running_costs'",
    ).first<{ sql: string }>();
    expect(table?.sql).toMatch(/"to_month" >= "from_month"/);
  });

  it('run with foreign key enforcement on', async () => {
    const row = await env.DB.prepare('PRAGMA foreign_keys').first<{ foreign_keys: number }>();
    expect(row?.foreign_keys).toBe(1);
  });
});
