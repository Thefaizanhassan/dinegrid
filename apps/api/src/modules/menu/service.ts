import {
  ADDON_GROUPS_MAX,
  effectiveGstRateBps,
  effectiveServiceChargeBps,
  MEDIA_LABELS,
  MEDIA_RULES,
  MENU_CATEGORIES_MAX,
  MENU_ITEMS_MAX,
  type AddonGroupDto,
  type CreateAddonGroupInput,
  type CreateCategoryInput,
  type CreateItemInput,
  type FieldIssue,
  type ItemAvailability,
  type MediaDto,
  type MenuCatalogueDto,
  type MenuCategoryDto,
  type MenuItemDto,
  type OutletMenuDto,
  type UpdateAddonGroupInput,
  type ReorderCategoriesInput,
  type UpdateCategoryInput,
  type UpdateItemInput,
} from '@dinegrid/shared';
import { sql, type SQL } from 'drizzle-orm';
import { batchAssertion, isBatchAssertionFailure } from '../../db/assert';
import type { BatchItem } from 'drizzle-orm/batch';
import { runBatch } from '../../db/client';
import { isUniqueViolation } from '../../db/errors';
import type {
  AddonGroup,
  AddonOption,
  MediaAsset,
  MenuCategory,
  MenuItem,
  MenuItemAddonGroup,
  MenuItemOutlet,
  MenuItemVariant,
} from '../../db/schema';
import type { TenantDb } from '../../db/tenant';
import type { TenantContext } from '../../env';
import { PRICES_INCLUDE_TAX } from '../../lib/config';
import { billingSettingsOf } from '../billing/service';
import { sha256HexBytes } from '../../lib/crypto';
import { errors } from '../../lib/errors';
import { isUuid, newId } from '../../lib/id';
import { IMAGE_EXTENSIONS } from '../../lib/images';
import { withoutUndefined } from '../../lib/object';
import { authorize, can } from '../../middleware/permissions';
import { auditEntry, changes, type AuditActor } from '../audit/service';
import { getBranch } from '../branches/service';
import { checkImage, mediaUrl, purgeDeleted } from '../profile/service';
import { requireUsable } from '../subscriptions/service';
import * as repo from './repo';

const MB = 1024 * 1024;
const STALE = 'Someone else changed this; reload and try again';

// ---------------------------------------------------------------- access

/**
 * The catalogue is shared by every outlet, so changing it needs `menu.manage` and work in
 * every outlet (decision D-093). Members limited to some outlets set availability there.
 */
function requireCatalogueEditor(ctx: TenantContext) {
  authorize(ctx, 'menu.manage');
  if (!ctx.membership.allBranches) {
    throw errors.forbidden('Only members who work in every outlet can change the menu');
  }
}

/** An outlet in the caller's scope (404 outside it, decision D-055). */
async function outletFor(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  permission: 'branch.view' | 'menu.manage',
) {
  if (!isUuid(branchId) || !can(ctx, 'branch.view', { branchId })) throw errors.notFound('Branch');
  if (!can(ctx, permission, { branchId })) throw errors.forbidden();
  return getBranch(tdb, branchId);
}

// ---------------------------------------------------------------- DTOs

function toMediaDto(m: MediaAsset | null): MediaDto | null {
  if (!m) return null;
  return {
    id: m.id,
    url: mediaUrl(m.id),
    contentType: m.contentType,
    byteSize: m.byteSize,
    width: m.width,
    height: m.height,
  };
}

export function toCategoryDto(c: MenuCategory): MenuCategoryDto {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    sortOrder: c.sortOrder,
    status: c.status,
    archivedAt: c.archivedAt,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

function groupBy<T, K>(rows: T[], key: (row: T) => K) {
  const map = new Map<K, T[]>();
  for (const row of rows) {
    const list = map.get(key(row));
    if (list) list.push(row);
    else map.set(key(row), [row]);
  }
  return map;
}

function toItemDto(
  row: { item: MenuItem; image: MediaAsset | null },
  variants: MenuItemVariant[],
  links: MenuItemAddonGroup[],
  outlets: MenuItemOutlet[],
): MenuItemDto {
  const i = row.item;
  return {
    id: i.id,
    categoryId: i.categoryId,
    name: i.name,
    description: i.description,
    foodType: i.foodType,
    taxRateBps: i.taxRateBps,
    image: toMediaDto(row.image),
    variants: variants.map((v) => ({
      id: v.id,
      name: v.name,
      priceMinor: v.priceMinor,
      sortOrder: v.sortOrder,
    })),
    addonGroupIds: links.map((l) => l.groupId),
    outlets: outlets.map((o) => ({ branchId: o.branchId, availability: o.availability })),
    sortOrder: i.sortOrder,
    status: i.status,
    version: i.version,
    archivedAt: i.archivedAt,
    createdAt: i.createdAt,
    updatedAt: i.updatedAt,
  };
}

function toGroupDto(g: AddonGroup, options: AddonOption[]): AddonGroupDto {
  return {
    id: g.id,
    name: g.name,
    minSelect: g.minSelect,
    maxSelect: g.maxSelect,
    options: options.map((o) => ({
      id: o.id,
      name: o.name,
      priceMinor: o.priceMinor,
      foodType: o.foodType,
      sortOrder: o.sortOrder,
    })),
    status: g.status,
    version: g.version,
    archivedAt: g.archivedAt,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
  };
}

// ---------------------------------------------------------------- reads

/** The whole catalogue for staff. `filter` applies to categories, items and groups. */
export async function getCatalogue(
  tdb: TenantDb,
  filter: repo.StatusFilter,
): Promise<MenuCatalogueDto> {
  const [categories, items, variants, links, outlets, groups, options] = await Promise.all([
    repo.listCategories(tdb, filter),
    repo.listItems(tdb, filter),
    repo.listVariants(tdb),
    repo.listItemGroupLinks(tdb),
    repo.listOutletStates(tdb),
    repo.listGroups(tdb, filter),
    repo.listOptions(tdb),
  ]);
  const variantsOf = groupBy(variants, (v) => v.itemId);
  const linksOf = groupBy(links, (l) => l.itemId);
  const outletsOf = groupBy(outlets, (o) => o.itemId);
  const optionsOf = groupBy(options, (o) => o.groupId);
  return {
    categories: categories.map(toCategoryDto),
    items: items.map((r) =>
      toItemDto(
        r,
        variantsOf.get(r.item.id) ?? [],
        linksOf.get(r.item.id) ?? [],
        outletsOf.get(r.item.id) ?? [],
      ),
    ),
    addonGroups: groups.map((g) => toGroupDto(g, optionsOf.get(g.id) ?? [])),
  };
}

export async function getItem(tdb: TenantDb, id: string): Promise<MenuItemDto> {
  const row = isUuid(id) ? await repo.findItem(tdb, id) : undefined;
  if (!row) throw errors.notFound('Menu item');
  const [variants, links, outlets] = await Promise.all([
    repo.listVariants(tdb, id),
    repo.listItemGroupLinks(tdb, id),
    repo.listOutletStates(tdb, { itemId: id }),
  ]);
  return toItemDto(row, variants, links, outlets);
}

export async function getGroup(tdb: TenantDb, id: string): Promise<AddonGroupDto> {
  const group = isUuid(id) ? await repo.findGroup(tdb, id) : undefined;
  if (!group) throw errors.notFound('Add-on group');
  return toGroupDto(group, await repo.listOptions(tdb, id));
}

async function getCategoryRow(tdb: TenantDb, id: string) {
  const category = isUuid(id) ? await repo.findCategory(tdb, id) : undefined;
  if (!category) throw errors.notFound('Category');
  return category;
}

/**
 * The menu one outlet offers now: active categories and items in menu order, without the
 * items the outlet hides; sold-out items are included and marked. Only active add-on
 * groups and options are offered. Guests (Task 2.6) and order pricing (Task 2.9) use this.
 */
export async function buildOutletMenu(tdb: TenantDb, branchId: string): Promise<OutletMenuDto> {
  const [categories, items, variants, links, groups, options, states, billing] = await Promise.all([
    repo.listCategories(tdb, 'active'),
    repo.listItems(tdb, 'active'),
    repo.listVariants(tdb),
    repo.listItemGroupLinks(tdb),
    repo.listGroups(tdb, 'active'),
    repo.listOptions(tdb),
    repo.listOutletStates(tdb, { branchId }),
    billingSettingsOf(tdb),
  ]);
  // Every dish carries the restaurant's GST rate (D-186); the per-dish rate is not used.
  const gstRateBps = effectiveGstRateBps(billing);
  const variantsOf = groupBy(variants, (v) => v.itemId);
  const linksOf = groupBy(links, (l) => l.itemId);
  const optionsOf = groupBy(options, (o) => o.groupId);
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const stateOf = new Map(states.map((s) => [s.itemId, s.availability]));
  const itemsOf = groupBy(
    items.filter((r) => stateOf.get(r.item.id) !== 'hidden'),
    (r) => r.item.categoryId,
  );

  return {
    branchId,
    pricesIncludeTax: PRICES_INCLUDE_TAX,
    gstRateBps,
    serviceChargeBps: effectiveServiceChargeBps(billing),
    categories: categories
      .map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        items: (itemsOf.get(c.id) ?? []).flatMap(({ item, image }) => {
          const itemVariants = variantsOf.get(item.id) ?? [];
          if (itemVariants.length === 0) return [];
          return [
            {
              id: item.id,
              name: item.name,
              description: item.description,
              foodType: item.foodType,
              taxRateBps: gstRateBps,
              imageUrl: image ? mediaUrl(image.id) : null,
              availability:
                stateOf.get(item.id) === 'sold_out'
                  ? ('sold_out' as const)
                  : ('available' as const),
              variants: itemVariants.map((v) => ({
                id: v.id,
                name: v.name,
                priceMinor: v.priceMinor,
              })),
              addonGroups: (linksOf.get(item.id) ?? []).flatMap((link) => {
                const group = groupById.get(link.groupId);
                const groupOptions = optionsOf.get(link.groupId) ?? [];
                if (!group || groupOptions.length === 0) return [];
                return [
                  {
                    id: group.id,
                    name: group.name,
                    minSelect: group.minSelect,
                    maxSelect: Math.min(group.maxSelect, groupOptions.length),
                    options: groupOptions.map((o) => ({
                      id: o.id,
                      name: o.name,
                      priceMinor: o.priceMinor,
                      foodType: o.foodType,
                    })),
                  },
                ];
              }),
            },
          ];
        }),
      }))
      .filter((c) => c.items.length > 0),
  };
}

export async function outletMenu(tdb: TenantDb, ctx: TenantContext, branchId: string) {
  await outletFor(tdb, ctx, branchId, 'branch.view');
  return buildOutletMenu(tdb, branchId);
}

// ---------------------------------------------------------------- helpers

type MenuAuditAction =
  | 'menu.category_created'
  | 'menu.category_updated'
  | 'menu.category_archived'
  | 'menu.category_restored'
  | 'menu.categories_reordered'
  | 'menu.item_created'
  | 'menu.item_updated'
  | 'menu.item_archived'
  | 'menu.item_restored'
  | 'menu.item_image_set'
  | 'menu.item_image_removed'
  | 'menu.item_availability_set'
  | 'menu.addon_group_created'
  | 'menu.addon_group_updated'
  | 'menu.addon_group_archived'
  | 'menu.addon_group_restored';

function audit(
  tdb: TenantDb,
  actor: AuditActor,
  action: MenuAuditAction,
  entityId: string,
  now: number,
  data: Record<string, unknown> = {},
) {
  const entityType = action.startsWith('menu.categor')
    ? 'menu_category'
    : action.startsWith('menu.addon_group')
      ? 'addon_group'
      : 'menu_item';
  return auditEntry(
    tdb.db,
    actor,
    { tenantId: tdb.tenantId, action, entityType, entityId, data },
    now,
  );
}

/**
 * A size cap of the catalogue: checked now and again inside the batch. The guard is
 * wrapped in an object because a query builder is thenable: returned bare from an async
 * function it would be awaited, i.e. run on its own outside the batch.
 */
async function sizeCap(tdb: TenantDb, name: string, countSql: SQL, max: number, what: string) {
  const row = await tdb.db.get<{ n: number }>(sql`SELECT ${countSql} AS n`);
  if ((row?.n ?? 0) >= max) throw errors.conflict(`The menu can have at most ${max} ${what}`);
  return { guard: batchAssertion(tdb.db, `menu_cap:${name}`, sql`${countSql} < ${max}`) };
}

/** Runs a batch and turns guard failures and duplicate names into client errors. */
type Statement = BatchItem<'sqlite'>;

async function runMenuBatch(tdb: TenantDb, statements: Statement[], onGuard: string) {
  try {
    await runBatch(tdb.db, statements);
  } catch (error) {
    if (isBatchAssertionFailure(error)) throw errors.conflict(onGuard);
    if (isUniqueViolation(error, 'menu_categories.name')) {
      throw errors.conflict('Category name already in use', {
        fields: [{ path: 'name', message: 'Another category has this name' }],
      });
    }
    if (isUniqueViolation(error, 'menu_items.name')) {
      throw errors.conflict('Item name already in use', {
        fields: [{ path: 'name', message: 'Another item in this category has this name' }],
      });
    }
    if (isUniqueViolation(error, 'addon_groups.name')) {
      throw errors.conflict('Add-on group name already in use', {
        fields: [{ path: 'name', message: 'Another add-on group has this name' }],
      });
    }
    throw error;
  }
}

// ---------------------------------------------------------------- categories

export async function createCategory(
  tdb: TenantDb,
  ctx: TenantContext,
  input: CreateCategoryInput,
  now: number,
  actor: AuditActor,
) {
  requireCatalogueEditor(ctx);
  await requireUsable(tdb, now);
  const cap = await sizeCap(
    tdb,
    'categories',
    repo.categoryCountSql(tdb),
    MENU_CATEGORIES_MAX,
    'categories',
  );
  const row = {
    id: newId(),
    name: input.name,
    description: input.description ?? null,
    sortOrder: input.sortOrder ?? (await repo.nextCategorySort(tdb)),
    status: 'active' as const,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await runMenuBatch(
    tdb,
    [
      cap.guard,
      repo.insertCategory(tdb, row),
      audit(tdb, actor, 'menu.category_created', row.id, now, { name: row.name }),
    ],
    `The menu can have at most ${MENU_CATEGORIES_MAX} categories`,
  );
  return { ...row, tenantId: tdb.tenantId } satisfies MenuCategory;
}

export async function updateCategory(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: UpdateCategoryInput,
  now: number,
  actor: AuditActor,
) {
  requireCatalogueEditor(ctx);
  const current = await getCategoryRow(tdb, id);
  if (current.status === 'archived') {
    throw errors.conflict('Restore the category before editing it');
  }
  await requireUsable(tdb, now);
  const patch = { ...withoutUndefined(input), updatedAt: now };
  const diff = changes(current, patch);
  if (Object.keys(diff).length === 0) return current;
  await runMenuBatch(
    tdb,
    [
      repo.updateCategory(tdb, id, patch),
      audit(tdb, actor, 'menu.category_updated', id, now, { changes: diff }),
    ],
    STALE,
  );
  return getCategoryRow(tdb, id);
}

/** Saves the order the active categories were dragged into (D-246). */
export async function reorderCategories(
  tdb: TenantDb,
  ctx: TenantContext,
  input: ReorderCategoriesInput,
  now: number,
  actor: AuditActor,
) {
  requireCatalogueEditor(ctx);
  await requireUsable(tdb, now);
  const before = await repo.listCategories(tdb, 'active');
  const ids = input.categoryIds;
  if (before.length !== ids.length || before.some((c, i) => c.id !== ids[i])) {
    await runMenuBatch(
      tdb,
      [
        batchAssertion(tdb.db, 'menu_categories_known', repo.activeCategoriesAreSql(tdb, ids)),
        repo.reorderCategories(tdb, ids, now),
        audit(tdb, actor, 'menu.categories_reordered', tdb.tenantId, now, { categoryIds: ids }),
      ],
      'The categories changed meanwhile. Check the list and arrange them again',
    );
  }
  return repo.listCategories(tdb, 'active');
}

/** Archive (only when it has no active item) or restore. Idempotent. */
export async function setCategoryArchived(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  archived: boolean,
  now: number,
  actor: AuditActor,
) {
  requireCatalogueEditor(ctx);
  const current = await getCategoryRow(tdb, id);
  if ((current.status === 'archived') === archived) return current;
  const guard = archived
    ? batchAssertion(tdb.db, 'menu_category_empty', repo.categoryEmptySql(tdb, id))
    : (
        await sizeCap(
          tdb,
          'categories',
          repo.categoryCountSql(tdb),
          MENU_CATEGORIES_MAX,
          'categories',
        )
      ).guard;
  if (!archived) await requireUsable(tdb, now);
  await runMenuBatch(
    tdb,
    [
      guard,
      repo.updateCategory(tdb, id, {
        status: archived ? 'archived' : 'active',
        archivedAt: archived ? now : null,
        updatedAt: now,
      }),
      audit(tdb, actor, archived ? 'menu.category_archived' : 'menu.category_restored', id, now),
    ],
    archived
      ? 'Archive or move the items in this category first'
      : `The menu can have at most ${MENU_CATEGORIES_MAX} categories`,
  );
  return getCategoryRow(tdb, id);
}

// ---------------------------------------------------------------- items

/** Every add-on group must exist and be active (422 on `addonGroupIds` otherwise). */
async function requireActiveGroups(tdb: TenantDb, ids: string[]) {
  if (ids.length === 0) return;
  const active = new Set((await repo.listGroups(tdb, 'active')).map((g) => g.id));
  const issues: FieldIssue[] = ids.flatMap((id, i) =>
    active.has(id)
      ? []
      : [{ path: `addonGroupIds.${i}`, message: 'Choose an active add-on group' }],
  );
  if (issues.length > 0) throw errors.validation(issues);
}

async function requireActiveCategory(tdb: TenantDb, categoryId: string) {
  const category = await repo.findCategory(tdb, categoryId);
  if (category?.status !== 'active') {
    throw errors.validation([{ path: 'categoryId', message: 'Choose an active category' }]);
  }
}

function groupLinks(tdb: TenantDb, itemId: string, groupIds: string[]) {
  return groupIds.map((groupId, i) => repo.insertItemGroupLink(tdb, itemId, groupId, i));
}

export async function createItem(
  tdb: TenantDb,
  ctx: TenantContext,
  input: CreateItemInput,
  now: number,
  actor: AuditActor,
) {
  requireCatalogueEditor(ctx);
  await requireUsable(tdb, now);
  await requireActiveCategory(tdb, input.categoryId);
  await requireActiveGroups(tdb, input.addonGroupIds);
  if (input.variants.some((v) => v.id !== undefined)) {
    throw errors.validation([{ path: 'variants', message: 'New items have no variant ids yet' }]);
  }
  const cap = await sizeCap(tdb, 'items', repo.itemCountSql(tdb), MENU_ITEMS_MAX, 'items');
  const id = newId();
  const row = {
    id,
    categoryId: input.categoryId,
    name: input.name,
    description: input.description ?? null,
    foodType: input.foodType,
    taxRateBps: input.taxRateBps,
    imageMediaId: null,
    sortOrder: input.sortOrder ?? (await repo.nextItemSort(tdb, input.categoryId)),
    status: 'active' as const,
    version: 1,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const variants = input.variants.map((v, i) => ({
    id: newId(),
    itemId: id,
    name: v.name,
    priceMinor: v.priceMinor,
    sortOrder: i,
    status: 'active' as const,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  }));
  await runMenuBatch(
    tdb,
    [
      cap.guard,
      batchAssertion(tdb.db, 'menu_category_active', repo.categoryActiveSql(tdb, input.categoryId)),
      repo.insertItem(tdb, row),
      ...variants.map((v) => repo.insertVariant(tdb, v)),
      ...groupLinks(tdb, id, input.addonGroupIds),
      audit(tdb, actor, 'menu.item_created', id, now, {
        name: row.name,
        categoryId: row.categoryId,
        variants: variants.map((v) => ({ name: v.name, priceMinor: v.priceMinor })),
      }),
    ],
    `The menu can have at most ${MENU_ITEMS_MAX} active items, and the category must be active`,
  );
  return getItem(tdb, id);
}

/**
 * Saves a whole item (see updateItemSchema). The version check runs inside the batch, so
 * of two saves from the same version one wins and the other gets 409.
 */
export async function updateItem(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: UpdateItemInput,
  now: number,
  actor: AuditActor,
) {
  requireCatalogueEditor(ctx);
  const current = await getItem(tdb, id);
  if (current.status === 'archived') throw errors.conflict('Restore the item before editing it');
  if (input.version !== current.version) throw errors.conflict(STALE);
  await requireUsable(tdb, now);
  if (input.categoryId !== current.categoryId) await requireActiveCategory(tdb, input.categoryId);
  await requireActiveGroups(
    tdb,
    input.addonGroupIds.filter((g) => !current.addonGroupIds.includes(g)),
  );
  const existing = new Map(current.variants.map((v) => [v.id, v]));
  const unknown: FieldIssue[] = input.variants.flatMap((v, i) =>
    v.id !== undefined && !existing.has(v.id)
      ? [{ path: `variants.${i}.id`, message: 'This variant is not part of the item' }]
      : [],
  );
  if (unknown.length > 0) throw errors.validation(unknown);

  const scalar = {
    categoryId: input.categoryId,
    name: input.name,
    description: input.description,
    foodType: input.foodType,
    taxRateBps: input.taxRateBps,
    ...(input.sortOrder === undefined ? {} : { sortOrder: input.sortOrder }),
  };
  const diff: Record<string, unknown> = changes(current, scalar);
  const before = current.variants.map((v) => ({ name: v.name, priceMinor: v.priceMinor }));
  const after = input.variants.map((v) => ({ name: v.name, priceMinor: v.priceMinor }));
  const variantsChanged =
    JSON.stringify(before) !== JSON.stringify(after) ||
    input.variants.some((v, i) => v.id !== current.variants[i]?.id);
  if (variantsChanged) diff.variants = { from: before, to: after };
  if (JSON.stringify(input.addonGroupIds) !== JSON.stringify(current.addonGroupIds)) {
    diff.addonGroupIds = { from: current.addonGroupIds, to: input.addonGroupIds };
  }
  if (Object.keys(diff).length === 0) return current;

  const kept = input.variants.flatMap((v) => (v.id === undefined ? [] : [v.id]));
  const variantStatements = input.variants.map((v, i) =>
    v.id === undefined
      ? repo.insertVariant(tdb, {
          id: newId(),
          itemId: id,
          name: v.name,
          priceMinor: v.priceMinor,
          sortOrder: i,
          status: 'active',
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
        })
      : repo.updateVariant(tdb, id, v.id, {
          name: v.name,
          priceMinor: v.priceMinor,
          sortOrder: i,
          updatedAt: now,
        }),
  );
  await runMenuBatch(
    tdb,
    [
      batchAssertion(tdb.db, 'menu_item_version', repo.itemVersionIsSql(tdb, id, input.version)),
      ...(input.categoryId === current.categoryId
        ? []
        : [
            batchAssertion(
              tdb.db,
              'menu_category_active',
              repo.categoryActiveSql(tdb, input.categoryId),
            ),
          ]),
      repo.updateItem(tdb, id, { ...scalar, updatedAt: now }),
      repo.archiveVariantsExcept(tdb, id, kept, now),
      ...variantStatements,
      repo.deleteItemGroupLinks(tdb, id),
      ...groupLinks(tdb, id, input.addonGroupIds),
      audit(tdb, actor, 'menu.item_updated', id, now, { changes: diff }),
    ],
    STALE,
  );
  return getItem(tdb, id);
}

/** Archive or restore an item (restoring needs an active category and room). Idempotent. */
export async function setItemArchived(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  archived: boolean,
  now: number,
  actor: AuditActor,
) {
  requireCatalogueEditor(ctx);
  const current = await getItem(tdb, id);
  if ((current.status === 'archived') === archived) return current;
  const guards: Statement[] = [];
  if (!archived) {
    await requireUsable(tdb, now);
    const category = await repo.findCategory(tdb, current.categoryId);
    if (category?.status !== 'active') {
      throw errors.conflict('Restore the category first');
    }
    guards.push(
      (await sizeCap(tdb, 'items', repo.itemCountSql(tdb), MENU_ITEMS_MAX, 'items')).guard,
      batchAssertion(
        tdb.db,
        'menu_category_active',
        repo.categoryActiveSql(tdb, current.categoryId),
      ),
    );
  }
  await runMenuBatch(
    tdb,
    [
      ...guards,
      repo.updateItem(tdb, id, {
        status: archived ? 'archived' : 'active',
        archivedAt: archived ? now : null,
        updatedAt: now,
      }),
      audit(tdb, actor, archived ? 'menu.item_archived' : 'menu.item_restored', id, now, {
        name: current.name,
      }),
    ],
    `The menu can have at most ${MENU_ITEMS_MAX} active items, and the category must be active`,
  );
  return getItem(tdb, id);
}

/**
 * Sets an item's state in one outlet. Allowed for `menu.manage` in that outlet, so branch
 * managers can mark their own outlet's items sold out. Idempotent.
 */
export async function setAvailability(
  tdb: TenantDb,
  ctx: TenantContext,
  branchId: string,
  itemId: string,
  availability: ItemAvailability,
  now: number,
  actor: AuditActor,
) {
  const branch = await outletFor(tdb, ctx, branchId, 'menu.manage');
  if (branch.status !== 'active') throw errors.conflict('Restore the outlet first');
  const item = await getItem(tdb, itemId);
  if (item.status !== 'active') throw errors.conflict('Restore the item first');
  await requireUsable(tdb, now);
  const currentState = item.outlets.find((o) => o.branchId === branchId)?.availability;
  if ((currentState ?? 'available') === availability) return item;
  await runMenuBatch(
    tdb,
    [
      availability === 'available'
        ? repo.clearOutletState(tdb, itemId, branchId)
        : repo.setOutletState(tdb, itemId, branchId, availability, actor.userId, now),
      audit(tdb, actor, 'menu.item_availability_set', itemId, now, {
        branchId,
        from: currentState ?? 'available',
        to: availability,
      }),
    ],
    STALE,
  );
  return getItem(tdb, itemId);
}

// ---------------------------------------------------------------- item photos

/** Sets (or replaces) an item's photo; the old one is deleted. Counts toward storage. */
export async function setItemImage(
  tdb: TenantDb,
  ctx: TenantContext,
  bucket: R2Bucket,
  itemId: string,
  declaredType: string | undefined,
  bytes: Uint8Array,
  now: number,
  actor: AuditActor & { userId: string },
) {
  requireCatalogueEditor(ctx);
  const item = await getItem(tdb, itemId);
  if (item.status !== 'active') throw errors.conflict('Restore the item first');
  const ent = await requireUsable(tdb, now);
  const info = checkImage('menu_item', declaredType, bytes);

  const maxMb = ent.plan.maxStorageMb;
  const used = repo.storageUsedExceptItemSql(tdb, itemId);
  if (maxMb !== null) {
    const row = await tdb.db.get<{ n: number }>(sql`SELECT ${used} AS n`);
    const usedBytes = row?.n ?? 0;
    if (usedBytes + bytes.byteLength > maxMb * MB) {
      throw errors.planLimitReached('maxStorageMb', maxMb, Math.ceil(usedBytes / MB));
    }
  }

  const id = newId();
  const media = {
    id,
    purpose: 'menu_item' as const,
    r2Key: `tenants/${tdb.tenantId}/menu/${id}.${IMAGE_EXTENSIONS[info.type]}`,
    contentType: info.type,
    byteSize: bytes.byteLength,
    width: info.width,
    height: info.height,
    sha256: await sha256HexBytes(bytes),
    createdByUserId: actor.userId,
    createdAt: now,
    deletedAt: null,
    purgedAt: null,
  };
  // Object first; removed again if the database write fails (as for branding, D-070).
  await bucket.put(media.r2Key, bytes, {
    httpMetadata: { contentType: info.type },
    customMetadata: { tenantId: tdb.tenantId, mediaId: id, purpose: 'menu_item', itemId },
    sha256: media.sha256,
  });
  try {
    await runBatch(tdb.db, [
      ...(maxMb === null
        ? []
        : [
            batchAssertion(
              tdb.db,
              'plan_limit:maxStorageMb',
              sql`${used} + ${bytes.byteLength} <= ${maxMb * MB}`,
            ),
          ]),
      batchAssertion(tdb.db, 'menu_item_version', repo.itemVersionIsSql(tdb, itemId, item.version)),
      repo.insertMedia(tdb, media),
      repo.deleteItemImage(tdb, itemId, now),
      repo.updateItem(tdb, itemId, { imageMediaId: id, updatedAt: now }),
      audit(tdb, actor, 'menu.item_image_set', itemId, now, {
        mediaId: id,
        contentType: info.type,
        byteSize: bytes.byteLength,
        width: info.width,
        height: info.height,
      }),
    ]);
  } catch (error) {
    await bucket.delete(media.r2Key).catch(() => undefined);
    if (isBatchAssertionFailure(error)) {
      // Either the storage guard or the version guard; tell which from the numbers now.
      if (maxMb !== null) {
        const row = await tdb.db.get<{ n: number }>(sql`SELECT ${used} AS n`);
        if ((row?.n ?? 0) + bytes.byteLength > maxMb * MB) {
          throw errors.planLimitReached('maxStorageMb', maxMb, maxMb);
        }
      }
      throw errors.conflict(STALE);
    }
    throw error;
  }
  await purgeDeleted(tdb, bucket, now, actor.requestId);
  return getItem(tdb, itemId);
}

/** Removes an item's photo. Allowed even when the subscription has ended (frees storage). */
export async function removeItemImage(
  tdb: TenantDb,
  ctx: TenantContext,
  bucket: R2Bucket,
  itemId: string,
  now: number,
  actor: AuditActor,
) {
  requireCatalogueEditor(ctx);
  const item = await getItem(tdb, itemId);
  if (!item.image) return item;
  await runBatch(tdb.db, [
    repo.deleteItemImage(tdb, itemId, now),
    repo.updateItem(tdb, itemId, { imageMediaId: null, updatedAt: now }),
    audit(tdb, actor, 'menu.item_image_removed', itemId, now, { mediaId: item.image.id }),
  ]);
  await purgeDeleted(tdb, bucket, now, actor.requestId);
  return getItem(tdb, itemId);
}

/** Largest accepted item photo, for the route's early size check. */
export const ITEM_IMAGE_MAX_BYTES = MEDIA_RULES.menu_item.maxBytes;
export const ITEM_IMAGE_TOO_LARGE = `Images for the ${MEDIA_LABELS.menu_item} must be at most ${ITEM_IMAGE_MAX_BYTES / MB} MB`;

// ---------------------------------------------------------------- add-on groups

function optionRow(groupId: string, o: { name: string; priceMinor: number }, i: number) {
  return { name: o.name, priceMinor: o.priceMinor, sortOrder: i, groupId };
}

export async function createGroup(
  tdb: TenantDb,
  ctx: TenantContext,
  input: CreateAddonGroupInput,
  now: number,
  actor: AuditActor,
) {
  requireCatalogueEditor(ctx);
  await requireUsable(tdb, now);
  if (input.options.some((o) => o.id !== undefined)) {
    throw errors.validation([{ path: 'options', message: 'New groups have no option ids yet' }]);
  }
  const cap = await sizeCap(
    tdb,
    'addon_groups',
    repo.groupCountSql(tdb),
    ADDON_GROUPS_MAX,
    'add-on groups',
  );
  const id = newId();
  const row = {
    id,
    name: input.name,
    minSelect: input.minSelect,
    maxSelect: input.maxSelect,
    status: 'active' as const,
    version: 1,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await runMenuBatch(
    tdb,
    [
      cap.guard,
      repo.insertGroup(tdb, row),
      ...input.options.map((o, i) =>
        repo.insertOption(tdb, {
          ...optionRow(id, o, i),
          id: newId(),
          foodType: o.foodType,
          status: 'active',
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
        }),
      ),
      audit(tdb, actor, 'menu.addon_group_created', id, now, {
        name: row.name,
        options: input.options.map((o) => ({ name: o.name, priceMinor: o.priceMinor })),
      }),
    ],
    `The menu can have at most ${ADDON_GROUPS_MAX} add-on groups`,
  );
  return getGroup(tdb, id);
}

/** Saves a whole group; options left out are archived. Version-checked like items. */
export async function updateGroup(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  input: UpdateAddonGroupInput,
  now: number,
  actor: AuditActor,
) {
  requireCatalogueEditor(ctx);
  const current = await getGroup(tdb, id);
  if (current.status === 'archived') throw errors.conflict('Restore the group before editing it');
  if (input.version !== current.version) throw errors.conflict(STALE);
  await requireUsable(tdb, now);
  const existing = new Set(current.options.map((o) => o.id));
  const unknown: FieldIssue[] = input.options.flatMap((o, i) =>
    o.id !== undefined && !existing.has(o.id)
      ? [{ path: `options.${i}.id`, message: 'This option is not part of the group' }]
      : [],
  );
  if (unknown.length > 0) throw errors.validation(unknown);

  const scalar = { name: input.name, minSelect: input.minSelect, maxSelect: input.maxSelect };
  const diff: Record<string, unknown> = changes(current, scalar);
  const view = (
    list: { id?: string | undefined; name: string; priceMinor: number; foodType: string }[],
  ) =>
    list.map((o) => ({ id: o.id, name: o.name, priceMinor: o.priceMinor, foodType: o.foodType }));
  if (JSON.stringify(view(current.options)) !== JSON.stringify(view(input.options))) {
    diff.options = {
      from: current.options.map((o) => ({ name: o.name, priceMinor: o.priceMinor })),
      to: input.options.map((o) => ({ name: o.name, priceMinor: o.priceMinor })),
    };
  }
  if (Object.keys(diff).length === 0) return current;

  const kept = input.options.flatMap((o) => (o.id === undefined ? [] : [o.id]));
  await runMenuBatch(
    tdb,
    [
      batchAssertion(tdb.db, 'addon_group_version', repo.groupVersionIsSql(tdb, id, input.version)),
      repo.updateGroup(tdb, id, { ...scalar, updatedAt: now }),
      repo.archiveOptionsExcept(tdb, id, kept, now),
      ...input.options.map((o, i) =>
        o.id === undefined
          ? repo.insertOption(tdb, {
              ...optionRow(id, o, i),
              id: newId(),
              foodType: o.foodType,
              status: 'active',
              archivedAt: null,
              createdAt: now,
              updatedAt: now,
            })
          : repo.updateOption(tdb, id, o.id, {
              name: o.name,
              priceMinor: o.priceMinor,
              foodType: o.foodType,
              sortOrder: i,
              updatedAt: now,
            }),
      ),
      audit(tdb, actor, 'menu.addon_group_updated', id, now, { changes: diff }),
    ],
    STALE,
  );
  return getGroup(tdb, id);
}

/**
 * Archive or restore a group. Items keep their link to an archived group, but it is not
 * offered until restored. Idempotent.
 */
export async function setGroupArchived(
  tdb: TenantDb,
  ctx: TenantContext,
  id: string,
  archived: boolean,
  now: number,
  actor: AuditActor,
) {
  requireCatalogueEditor(ctx);
  const current = await getGroup(tdb, id);
  if ((current.status === 'archived') === archived) return current;
  const guards: Statement[] = [];
  if (!archived) {
    await requireUsable(tdb, now);
    guards.push(
      (
        await sizeCap(
          tdb,
          'addon_groups',
          repo.groupCountSql(tdb),
          ADDON_GROUPS_MAX,
          'add-on groups',
        )
      ).guard,
    );
  }
  await runMenuBatch(
    tdb,
    [
      ...guards,
      repo.updateGroup(tdb, id, {
        status: archived ? 'archived' : 'active',
        archivedAt: archived ? now : null,
        updatedAt: now,
      }),
      audit(
        tdb,
        actor,
        archived ? 'menu.addon_group_archived' : 'menu.addon_group_restored',
        id,
        now,
        { name: current.name },
      ),
    ],
    `The menu can have at most ${ADDON_GROUPS_MAX} add-on groups`,
  );
  return getGroup(tdb, id);
}
