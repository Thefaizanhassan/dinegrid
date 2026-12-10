import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { guest, place, sampleOrder, setup, T } from '../../test/helpers/orders';

/**
 * Migrations that rebuild tables must keep every row and every link between rows. These
 * tests build real data through the API (in `DB`, which has every migration), copy it into
 * an empty database (`MIGRATION_DB`) migrated only up to the migration before the one under
 * test, then apply that migration and compare.
 */

const mdb = () => env.MIGRATION_DB;

/** Tables in the order their rows can be inserted (parents before children). */
const TABLES_UP_TO_ORDERS = [
  'tenants',
  'users',
  'memberships',
  'branches',
  'floors',
  'dining_tables',
  'qr_codes',
  'dining_sessions',
  'customers',
  'guest_sessions',
  'media_assets',
  'menu_categories',
  'menu_items',
  'menu_item_variants',
  'addon_groups',
  'addon_options',
  'orders',
  'order_items',
  'order_item_addons',
];

async function columnsOf(db: D1Database, table: string): Promise<string[]> {
  const { results } = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  return results.map((c) => c.name);
}

/** Copies every row of `tables` from DB into MIGRATION_DB, using the columns it has there. */
async function copyRows(tables: string[]) {
  for (const table of tables) {
    const cols = await columnsOf(mdb(), table);
    const list = cols.map((c) => `"${c}"`).join(', ');
    const { results } = await env.DB.prepare(`SELECT ${list} FROM ${table}`).all<
      Record<string, unknown>
    >();
    const insert = `INSERT INTO ${table} (${list}) VALUES (${cols.map(() => '?').join(', ')})`;
    if (results.length > 0) {
      await mdb().batch(
        results.map((r) =>
          mdb()
            .prepare(insert)
            .bind(...cols.map((c) => r[c] ?? null)),
        ),
      );
    }
  }
}

const rows = async (db: D1Database, sql: string) => (await db.prepare(sql).all()).results;

describe('0015 rebuilds the order tables, 0016 and 0017 the outbox', () => {
  it('keeps every order, line and add-on and the links between them', async () => {
    const { owner, tokens, menu } = await setup();
    const meera = await guest(tokens[0], 'Meera');
    const first = await place(meera, sampleOrder(menu));
    const second = await place(meera, sampleOrder(menu));
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    await owner.post(`${T}/orders/${first.body?.data.order.id}/confirm`);
    await owner.post(`${T}/orders/${second.body?.data.order.id}/reject`, { reason: 'Closed' });

    const before = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith('0015_'));
    expect(before).toBeGreaterThan(0);
    await applyD1Migrations(mdb(), env.TEST_MIGRATIONS.slice(0, before));
    expect(await columnsOf(mdb(), 'orders')).not.toContain('auto_confirmed');
    await copyRows(TABLES_UP_TO_ORDERS);

    const orderCols = (await columnsOf(mdb(), 'orders')).map((c) => `"${c}"`).join(', ');
    const snapshot = async (db: D1Database) => ({
      orders: await rows(db, `SELECT ${orderCols} FROM orders ORDER BY id`),
      lines: await rows(db, 'SELECT * FROM order_items ORDER BY id'),
      addons: await rows(db, 'SELECT * FROM order_item_addons ORDER BY id'),
    });
    const copied = await snapshot(mdb());
    expect(copied.orders).toHaveLength(2);
    expect(copied.lines).toHaveLength(4);
    expect(copied.addons).toHaveLength(4);

    await applyD1Migrations(mdb(), env.TEST_MIGRATIONS.slice(0, before + 1));
    expect(await snapshot(mdb())).toEqual(copied);
    expect(await rows(mdb(), 'SELECT DISTINCT auto_confirmed FROM orders')).toEqual([
      { auto_confirmed: 0 },
    ]);
    // Links still enforced, now to the rebuilt tables.
    expect(await rows(mdb(), 'PRAGMA foreign_key_check')).toEqual([]);
    const fks = await rows(mdb(), 'SELECT "table" FROM pragma_foreign_key_list(\'order_items\')');
    expect(fks).toContainEqual({ table: 'orders' });
    const addonFks = await rows(
      mdb(),
      'SELECT "table" FROM pragma_foreign_key_list(\'order_item_addons\')',
    );
    expect(addonFks).toContainEqual({ table: 'order_items' });
    await expect(
      mdb()
        .prepare(
          "INSERT INTO order_item_addons SELECT 'x', tenant_id, 'no-such-line', option_id, group_name, option_name, price_minor, food_type, 9 FROM order_item_addons LIMIT 1",
        )
        .run(),
    ).rejects.toThrow(/FOREIGN KEY/);
    expect(
      await rows(mdb(), "SELECT name FROM sqlite_schema WHERE name LIKE '\\_\\_%' ESCAPE '\\'"),
    ).toEqual([]);

    // 0016 rebuilds outbox_events (a new event type in its CHECK): every event is kept.
    await copyRows(['outbox_events']);
    const events = await rows(mdb(), 'SELECT * FROM outbox_events ORDER BY id');
    expect(events.length).toBeGreaterThanOrEqual(3);
    await applyD1Migrations(mdb(), env.TEST_MIGRATIONS.slice(0, before + 2));
    expect(env.TEST_MIGRATIONS[before + 1]?.name).toMatch(/^0016_/);
    expect(await rows(mdb(), 'SELECT * FROM outbox_events ORDER BY id')).toEqual(events);
    expect(await snapshot(mdb())).toEqual(copied);
    expect(await rows(mdb(), 'PRAGMA foreign_key_check')).toEqual([]);
    expect(await rows(mdb(), 'SELECT count(*) AS n FROM kitchen_items')).toEqual([{ n: 0 }]);

    // 0017 rebuilds outbox_events again (assistance and table events): still every event.
    await applyD1Migrations(mdb(), env.TEST_MIGRATIONS.slice(0, before + 3));
    expect(env.TEST_MIGRATIONS[before + 2]?.name).toMatch(/^0017_/);
    expect(await rows(mdb(), 'SELECT * FROM outbox_events ORDER BY id')).toEqual(events);
    expect(await snapshot(mdb())).toEqual(copied);
    expect(await rows(mdb(), 'PRAGMA foreign_key_check')).toEqual([]);
    expect(await rows(mdb(), 'SELECT count(*) AS n FROM assistance_requests')).toEqual([{ n: 0 }]);
  });
});
