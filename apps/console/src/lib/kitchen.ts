import {
  STATION_ROUTES_MAX,
  type KitchenItemStatus,
  type KitchenTicketDto,
  type MenuCatalogueDto,
  type MenuCategoryDto,
  type MenuItemDto,
  type OrderProgress,
  type StationRouteDto,
} from '@dinegrid/shared';

/** What staff see for an item's state. */
export const KITCHEN_STATUS_TEXT: Record<KitchenItemStatus, string> = {
  queued: 'Waiting',
  preparing: 'Preparing',
  ready: 'Ready',
  served: 'Served',
};

/** What staff see for an order's progress in the kitchen. */
export const ORDER_PROGRESS_TEXT: Record<OrderProgress, string> = {
  queued: 'In the kitchen',
  preparing: 'Being prepared',
  partially_ready: 'Partly ready',
  ready: 'Ready to serve',
  served: 'Served',
};

export type KitchenAction = {
  from: KitchenItemStatus;
  to: KitchenItemStatus;
  label: string;
  /** The step back, for a tap by mistake. */
  undo: boolean;
};

const FORWARD: Partial<Record<KitchenItemStatus, { to: KitchenItemStatus; label: string }>> = {
  queued: { to: 'preparing', label: 'Start' },
  preparing: { to: 'ready', label: 'Ready' },
  ready: { to: 'served', label: 'Served' },
};
const BACK: Partial<Record<KitchenItemStatus, KitchenItemStatus>> = {
  preparing: 'queued',
  ready: 'preparing',
  served: 'ready',
};

/**
 * The buttons an item shows: the next step and the step back, each only for staff who may
 * make it (the server checks the same rule: serving is `order.serve`, the rest
 * `kitchen.update`).
 */
export function kitchenActions(
  status: KitchenItemStatus,
  rights: { kitchen: boolean; serve: boolean },
): KitchenAction[] {
  const allowed = (from: KitchenItemStatus, to: KitchenItemStatus) =>
    from === 'served' || to === 'served' ? rights.serve : rights.kitchen;
  const actions: KitchenAction[] = [];
  const next = FORWARD[status];
  if (next && allowed(status, next.to)) {
    actions.push({ from: status, to: next.to, label: next.label, undo: false });
  }
  const back = BACK[status];
  if (back && allowed(status, back)) {
    actions.push({ from: status, to: back, label: 'Undo', undo: true });
  }
  return actions;
}

/** The ticket's items that are at `status`: what a "Start all" or "All ready" button moves. */
export function itemsAt(ticket: KitchenTicketDto, status: KitchenItemStatus): string[] {
  return ticket.items.filter((i) => i.status === status).map((i) => i.id);
}

/** The station filter of the kitchen display, as the address (`?station=`) keeps it. */
export function stationParam(value: string | null, stationIds: readonly string[]): string {
  if (value === 'none') return 'none';
  if (value && stationIds.includes(value)) return value;
  return 'all';
}

/** Dishes of the menu by category, in menu order, for the routing table. */
export function dishesByCategory(
  menu: Pick<MenuCatalogueDto, 'categories' | 'items'>,
): { category: MenuCategoryDto; items: MenuItemDto[] }[] {
  const categories = [...menu.categories].sort((a, b) => a.sortOrder - b.sortOrder);
  return categories
    .map((category) => ({
      category,
      items: menu.items
        .filter((i) => i.categoryId === category.id)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    }))
    .filter((group) => group.items.length > 0);
}

/** Dish id → station id ('' for "the default station"). */
export type RouteDraft = Record<string, string>;

export function draftFrom(routes: readonly StationRouteDto[]): RouteDraft {
  return Object.fromEntries(routes.map((r) => [r.itemId, r.stationId]));
}

/**
 * What changed between the saved routes and the draft, in the shape the API takes, split
 * into requests of at most `STATION_ROUTES_MAX` dishes.
 */
export function routeChanges(
  saved: readonly StationRouteDto[],
  draft: RouteDraft,
): { itemId: string; stationId: string | null }[][] {
  const before = draftFrom(saved);
  const ids = new Set([...Object.keys(before), ...Object.keys(draft)]);
  const changes: { itemId: string; stationId: string | null }[] = [];
  for (const itemId of [...ids].sort()) {
    const was = before[itemId] ?? '';
    const now = draft[itemId] ?? '';
    if (was !== now) changes.push({ itemId, stationId: now === '' ? null : now });
  }
  const chunks: (typeof changes)[] = [];
  for (let i = 0; i < changes.length; i += STATION_ROUTES_MAX) {
    chunks.push(changes.slice(i, i + STATION_ROUTES_MAX));
  }
  return chunks;
}
