import type { ItemAvailability, MenuEntryStatus } from '@dinegrid/shared';
import { and, asc, eq, isNull, notInArray, sql, type SQL } from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import {
  addonGroups,
  addonOptions,
  mediaAssets,
  menuCategories,
  menuItemAddonGroups,
  menuItemOutlets,
  menuItemVariants,
  menuItems,
  type AddonGroup,
  type AddonOption,
  type MenuCategory,
  type MenuItem,
  type MenuItemVariant,
  type NewAddonGroup,
  type NewAddonOption,
  type NewMenuCategory,
  type NewMenuItem,
  type NewMediaAsset,
  type NewMenuItemVariant,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';

/**
 * Queries load a restaurant's whole catalogue per table rather than "WHERE id IN (...)":
 * D1 allows at most 100 bound parameters per statement, and the catalogue is capped in
 * size (MENU_ITEMS_MAX etc.). Inserts are one row per statement for the same reason.
 */

export type StatusFilter = MenuEntryStatus | 'all';

const statusIs = (column: AnySQLiteColumn, filter: StatusFilter) =>
  filter === 'all' ? undefined : eq(column, filter);

type Patch<T> = Partial<Omit<T, 'id' | 'tenantId' | 'createdAt'>>;

// ---------------------------------------------------------------- categories

export function listCategories(tdb: TenantDb, filter: StatusFilter) {
  return tdb.db
    .select()
    .from(menuCategories)
    .where(tdb.scope(menuCategories.tenantId, statusIs(menuCategories.status, filter)))
    .orderBy(asc(menuCategories.sortOrder), asc(menuCategories.name))
    .all();
}

export function findCategory(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(menuCategories)
    .where(tdb.scope(menuCategories.tenantId, eq(menuCategories.id, id)))
    .get();
}

export function insertCategory(tdb: TenantDb, row: Omit<NewMenuCategory, 'tenantId'>) {
  return tdb.db.insert(menuCategories).values(tdb.row<NewMenuCategory>(row));
}

export function updateCategory(tdb: TenantDb, id: string, patch: Patch<MenuCategory>) {
  return tdb.db
    .update(menuCategories)
    .set(patch)
    .where(tdb.scope(menuCategories.tenantId, eq(menuCategories.id, id)));
}

/** SQL: the category is active (an in-batch guard for adding or restoring items). */
export function categoryActiveSql(tdb: TenantDb, categoryId: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${menuCategories} WHERE ${menuCategories.id} = ${categoryId}
    AND ${menuCategories.tenantId} = ${tdb.tenantId} AND ${menuCategories.status} = 'active')`;
}

/** SQL: the category has no active item (an in-batch guard for archiving it). */
export function categoryEmptySql(tdb: TenantDb, categoryId: string): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM ${menuItems} WHERE ${menuItems.categoryId} = ${categoryId}
    AND ${menuItems.tenantId} = ${tdb.tenantId} AND ${menuItems.status} = 'active')`;
}

export function categoryCountSql(tdb: TenantDb): SQL {
  return sql`(SELECT count(*) FROM ${menuCategories} WHERE ${menuCategories.tenantId} = ${tdb.tenantId}
    AND ${menuCategories.status} = 'active')`;
}

/** SQL: `ids` are exactly the restaurant's active categories (an in-batch guard, D-246). */
export function activeCategoriesAreSql(tdb: TenantDb, ids: string[]): SQL {
  const list = JSON.stringify(ids);
  return sql`${categoryCountSql(tdb)} = ${ids.length} AND ${ids.length} = (
    SELECT count(*) FROM ${menuCategories} WHERE ${menuCategories.tenantId} = ${tdb.tenantId}
    AND ${menuCategories.status} = 'active'
    AND ${menuCategories.id} IN (SELECT value FROM json_each(${list})))`;
}

/** Numbers the active categories in the order given; archived ones go after them. */
export function reorderCategories(tdb: TenantDb, ids: string[], now: number) {
  const list = JSON.stringify(ids);
  return tdb.db
    .update(menuCategories)
    .set({
      sortOrder: sql`coalesce((SELECT key FROM json_each(${list}) WHERE value = ${menuCategories.id}), ${ids.length})`,
      updatedAt: now,
    })
    .where(tdb.scope(menuCategories.tenantId));
}

export async function nextCategorySort(tdb: TenantDb) {
  const row = await tdb.db
    .select({ n: sql<number>`coalesce(max(${menuCategories.sortOrder}) + 1, 0)` })
    .from(menuCategories)
    .where(tdb.scope(menuCategories.tenantId))
    .get();
  return Math.min(row?.n ?? 0, 10_000);
}

// ---------------------------------------------------------------- items

const itemColumns = { item: menuItems, image: mediaAssets };

/** Items with their photo (null when none or deleted). */
function itemsQuery(tdb: TenantDb, where: SQL) {
  return tdb.db
    .select(itemColumns)
    .from(menuItems)
    .leftJoin(
      mediaAssets,
      and(
        eq(mediaAssets.id, menuItems.imageMediaId),
        eq(mediaAssets.tenantId, menuItems.tenantId),
        isNull(mediaAssets.deletedAt),
      ),
    )
    .where(where);
}

export function listItems(tdb: TenantDb, filter: StatusFilter) {
  return itemsQuery(tdb, tdb.scope(menuItems.tenantId, statusIs(menuItems.status, filter)))
    .orderBy(asc(menuItems.sortOrder), asc(menuItems.name))
    .all();
}

export function findItem(tdb: TenantDb, id: string) {
  return itemsQuery(tdb, tdb.scope(menuItems.tenantId, eq(menuItems.id, id))).get();
}

/** Active variants of every item (or of one item), in order. */
export function listVariants(tdb: TenantDb, itemId?: string) {
  return tdb.db
    .select()
    .from(menuItemVariants)
    .where(
      tdb.scope(
        menuItemVariants.tenantId,
        eq(menuItemVariants.status, 'active'),
        itemId === undefined ? undefined : eq(menuItemVariants.itemId, itemId),
      ),
    )
    .orderBy(asc(menuItemVariants.sortOrder), asc(menuItemVariants.createdAt))
    .all();
}

export function listItemGroupLinks(tdb: TenantDb, itemId?: string) {
  return tdb.db
    .select()
    .from(menuItemAddonGroups)
    .where(
      tdb.scope(
        menuItemAddonGroups.tenantId,
        itemId === undefined ? undefined : eq(menuItemAddonGroups.itemId, itemId),
      ),
    )
    .orderBy(asc(menuItemAddonGroups.sortOrder))
    .all();
}

/** Outlet states (sold out / hidden) of every item, one item, or one outlet. */
export function listOutletStates(tdb: TenantDb, by: { itemId?: string; branchId?: string } = {}) {
  return tdb.db
    .select()
    .from(menuItemOutlets)
    .where(
      tdb.scope(
        menuItemOutlets.tenantId,
        by.itemId === undefined ? undefined : eq(menuItemOutlets.itemId, by.itemId),
        by.branchId === undefined ? undefined : eq(menuItemOutlets.branchId, by.branchId),
      ),
    )
    .all();
}

export function insertItem(tdb: TenantDb, row: Omit<NewMenuItem, 'tenantId'>) {
  return tdb.db.insert(menuItems).values(tdb.row<NewMenuItem>(row));
}

/** Changes an item and raises its version by one. */
export function updateItem(tdb: TenantDb, id: string, patch: Patch<MenuItem>) {
  return tdb.db
    .update(menuItems)
    .set({ ...patch, version: sql`${menuItems.version} + 1` })
    .where(tdb.scope(menuItems.tenantId, eq(menuItems.id, id)));
}

/** SQL: the item's version is still `version` (in-batch guard against lost updates). */
export function itemVersionIsSql(tdb: TenantDb, id: string, version: number): SQL {
  return sql`(SELECT ${menuItems.version} FROM ${menuItems} WHERE ${menuItems.id} = ${id}
    AND ${menuItems.tenantId} = ${tdb.tenantId}) = ${version}`;
}

export function itemCountSql(tdb: TenantDb): SQL {
  return sql`(SELECT count(*) FROM ${menuItems} WHERE ${menuItems.tenantId} = ${tdb.tenantId}
    AND ${menuItems.status} = 'active')`;
}

export async function nextItemSort(tdb: TenantDb, categoryId: string) {
  const row = await tdb.db
    .select({ n: sql<number>`coalesce(max(${menuItems.sortOrder}) + 1, 0)` })
    .from(menuItems)
    .where(tdb.scope(menuItems.tenantId, eq(menuItems.categoryId, categoryId)))
    .get();
  return Math.min(row?.n ?? 0, 10_000);
}

export function insertVariant(tdb: TenantDb, row: Omit<NewMenuItemVariant, 'tenantId'>) {
  return tdb.db.insert(menuItemVariants).values(tdb.row<NewMenuItemVariant>(row));
}

export function updateVariant(
  tdb: TenantDb,
  itemId: string,
  id: string,
  patch: Patch<MenuItemVariant>,
) {
  return tdb.db
    .update(menuItemVariants)
    .set(patch)
    .where(
      tdb.scope(
        menuItemVariants.tenantId,
        eq(menuItemVariants.id, id),
        eq(menuItemVariants.itemId, itemId),
      ),
    );
}

/** Archives the item's active variants other than `keep`. */
export function archiveVariantsExcept(tdb: TenantDb, itemId: string, keep: string[], now: number) {
  return tdb.db
    .update(menuItemVariants)
    .set({ status: 'archived', archivedAt: now, updatedAt: now })
    .where(
      tdb.scope(
        menuItemVariants.tenantId,
        eq(menuItemVariants.itemId, itemId),
        eq(menuItemVariants.status, 'active'),
        keep.length > 0 ? notInArray(menuItemVariants.id, keep) : undefined,
      ),
    );
}

export function deleteItemGroupLinks(tdb: TenantDb, itemId: string) {
  return tdb.db
    .delete(menuItemAddonGroups)
    .where(tdb.scope(menuItemAddonGroups.tenantId, eq(menuItemAddonGroups.itemId, itemId)));
}

export function insertItemGroupLink(
  tdb: TenantDb,
  itemId: string,
  groupId: string,
  sortOrder: number,
) {
  return tdb.db
    .insert(menuItemAddonGroups)
    .values(tdb.row<typeof menuItemAddonGroups.$inferInsert>({ itemId, groupId, sortOrder }));
}

// ---------------------------------------------------------------- outlet availability

export function setOutletState(
  tdb: TenantDb,
  itemId: string,
  branchId: string,
  availability: Exclude<ItemAvailability, 'available'>,
  userId: string | null,
  now: number,
) {
  return tdb.db
    .insert(menuItemOutlets)
    .values(
      tdb.row<typeof menuItemOutlets.$inferInsert>({
        itemId,
        branchId,
        availability,
        updatedByUserId: userId,
        updatedAt: now,
      }),
    )
    .onConflictDoUpdate({
      target: [menuItemOutlets.itemId, menuItemOutlets.branchId],
      set: { availability, updatedByUserId: userId, updatedAt: now },
    });
}

export function clearOutletState(tdb: TenantDb, itemId: string, branchId: string) {
  return tdb.db
    .delete(menuItemOutlets)
    .where(
      tdb.scope(
        menuItemOutlets.tenantId,
        eq(menuItemOutlets.itemId, itemId),
        eq(menuItemOutlets.branchId, branchId),
      ),
    );
}

// ---------------------------------------------------------------- photos

export function insertMedia(tdb: TenantDb, row: Omit<NewMediaAsset, 'tenantId'>) {
  return tdb.db.insert(mediaAssets).values(tdb.row<NewMediaAsset>(row));
}

/** Marks the item's current photo (if any) as deleted. Runs in the batch. */
export function deleteItemImage(tdb: TenantDb, itemId: string, now: number) {
  return tdb.db
    .update(mediaAssets)
    .set({ deletedAt: now })
    .where(
      tdb.scope(
        mediaAssets.tenantId,
        isNull(mediaAssets.deletedAt),
        sql`${mediaAssets.id} = (SELECT ${menuItems.imageMediaId} FROM ${menuItems}
          WHERE ${menuItems.id} = ${itemId} AND ${menuItems.tenantId} = ${tdb.tenantId})`,
      ),
    );
}

/** SQL: bytes stored by the restaurant, not counting the item's current photo. */
export function storageUsedExceptItemSql(tdb: TenantDb, itemId: string): SQL {
  return sql`coalesce((SELECT sum(${mediaAssets.byteSize}) FROM ${mediaAssets}
    WHERE ${mediaAssets.tenantId} = ${tdb.tenantId} AND ${mediaAssets.deletedAt} IS NULL
      AND ${mediaAssets.id} IS NOT (SELECT ${menuItems.imageMediaId} FROM ${menuItems}
        WHERE ${menuItems.id} = ${itemId} AND ${menuItems.tenantId} = ${tdb.tenantId})), 0)`;
}

// ---------------------------------------------------------------- add-on groups

export function listGroups(tdb: TenantDb, filter: StatusFilter) {
  return tdb.db
    .select()
    .from(addonGroups)
    .where(tdb.scope(addonGroups.tenantId, statusIs(addonGroups.status, filter)))
    .orderBy(asc(addonGroups.name))
    .all();
}

export function findGroup(tdb: TenantDb, id: string) {
  return tdb.db
    .select()
    .from(addonGroups)
    .where(tdb.scope(addonGroups.tenantId, eq(addonGroups.id, id)))
    .get();
}

/** Active options of every group (or of one group), in order. */
export function listOptions(tdb: TenantDb, groupId?: string) {
  return tdb.db
    .select()
    .from(addonOptions)
    .where(
      tdb.scope(
        addonOptions.tenantId,
        eq(addonOptions.status, 'active'),
        groupId === undefined ? undefined : eq(addonOptions.groupId, groupId),
      ),
    )
    .orderBy(asc(addonOptions.sortOrder), asc(addonOptions.createdAt))
    .all();
}

export function insertGroup(tdb: TenantDb, row: Omit<NewAddonGroup, 'tenantId'>) {
  return tdb.db.insert(addonGroups).values(tdb.row<NewAddonGroup>(row));
}

/** Changes a group and raises its version by one. */
export function updateGroup(tdb: TenantDb, id: string, patch: Patch<AddonGroup>) {
  return tdb.db
    .update(addonGroups)
    .set({ ...patch, version: sql`${addonGroups.version} + 1` })
    .where(tdb.scope(addonGroups.tenantId, eq(addonGroups.id, id)));
}

export function groupVersionIsSql(tdb: TenantDb, id: string, version: number): SQL {
  return sql`(SELECT ${addonGroups.version} FROM ${addonGroups} WHERE ${addonGroups.id} = ${id}
    AND ${addonGroups.tenantId} = ${tdb.tenantId}) = ${version}`;
}

export function groupCountSql(tdb: TenantDb): SQL {
  return sql`(SELECT count(*) FROM ${addonGroups} WHERE ${addonGroups.tenantId} = ${tdb.tenantId}
    AND ${addonGroups.status} = 'active')`;
}

export function insertOption(tdb: TenantDb, row: Omit<NewAddonOption, 'tenantId'>) {
  return tdb.db.insert(addonOptions).values(tdb.row<NewAddonOption>(row));
}

export function updateOption(
  tdb: TenantDb,
  groupId: string,
  id: string,
  patch: Patch<AddonOption>,
) {
  return tdb.db
    .update(addonOptions)
    .set(patch)
    .where(
      tdb.scope(addonOptions.tenantId, eq(addonOptions.id, id), eq(addonOptions.groupId, groupId)),
    );
}

export function archiveOptionsExcept(tdb: TenantDb, groupId: string, keep: string[], now: number) {
  return tdb.db
    .update(addonOptions)
    .set({ status: 'archived', archivedAt: now, updatedAt: now })
    .where(
      tdb.scope(
        addonOptions.tenantId,
        eq(addonOptions.groupId, groupId),
        eq(addonOptions.status, 'active'),
        keep.length > 0 ? notInArray(addonOptions.id, keep) : undefined,
      ),
    );
}
