import { FLOOR_POSITION_MAX, type FloorTableDto } from '@dinegrid/shared';
import { CHAIR_GAP, type SceneTable } from './home';

/**
 * The geometry of the 3D floor (D-229): each table's shape, the size of its floor, where the
 * tables stand, and how a drag on the screen moves a table on the floor. The view has no
 * perspective, so moving a finger by a distance always moves the table by the same distance.
 */

export type Shape = Pick<SceneTable, 'w' | 'd' | 'seats' | 'shape'>;
export type Place = { x: number; y: number };
export type Plan = { w: number; d: number; cols: number; rows: number };

/** The camera: tilted back, then turned. The CSS reads the same angles. */
export const TILT_DEG = 52;
export const TURN_DEG = 38;
/** Room above the back corner for the signs over the tables, in screen pixels. */
export const SIGN_ROOM = 96;
/** An arrow key moves a table by this much of the floor; with Shift, by one. */
export const KEY_STEP = 25;

/** Round for fewer than 4 seats, square for 4, long for 5 or more; one chair per seat. */
export function tableShape(seats: number): Shape {
  if (seats < 4) return { w: 72, d: 72, seats, shape: 'round' };
  if (seats === 4) return { w: 80, d: 80, seats, shape: 'square' };
  const perSide = Math.ceil((seats - (seats >= 6 ? 2 : 0)) / 2);
  const spacing = perSide > 8 ? 27 : 38;
  return { w: Math.max(116, perSide * spacing), d: 76, seats, shape: 'square' };
}

/** Half of the floor a table and its chairs take, from the table's centre. */
const reach = (s: Shape) => ({
  x: s.w / 2 + CHAIR_GAP + 14,
  y: s.d / 2 + CHAIR_GAP + 14,
});

/** A floor large enough for every table side by side, near square. */
export function floorPlan(shapes: readonly Shape[]): Plan {
  const cols = Math.max(2, Math.ceil(Math.sqrt(shapes.length)));
  const rows = Math.max(2, Math.ceil(shapes.length / cols));
  const cellW = Math.max(170, ...shapes.map((s) => reach(s).x * 2 + 16));
  const cellD = Math.max(170, ...shapes.map((s) => reach(s).y * 2 + 16));
  return { w: cols * cellW, d: rows * cellD, cols, rows };
}

export const clampPlace = (p: Place): Place => ({
  x: Math.round(Math.min(FLOOR_POSITION_MAX, Math.max(0, p.x))),
  y: Math.round(Math.min(FLOOR_POSITION_MAX, Math.max(0, p.y))),
});

/**
 * Where each table stands: its saved place, else the free spot of the grid farthest from
 * being taken. With nothing arranged yet, the tables fill the grid row by row.
 */
export function placeTables(
  tables: readonly { id: string; position: Place | null }[],
  plan: Pick<Plan, 'cols' | 'rows'>,
): Map<string, Place> {
  const at = (i: number, n: number) => Math.round((i / Math.max(1, n - 1)) * FLOOR_POSITION_MAX);
  const spots: Place[] = [];
  for (let r = 0; r < plan.rows; r++) {
    for (let c = 0; c < plan.cols; c++) spots.push({ x: at(c, plan.cols), y: at(r, plan.rows) });
  }
  const placed = new Map<string, Place>();
  for (const t of tables) if (t.position) placed.set(t.id, clampPlace(t.position));
  const near = Math.min(1 / Math.max(1, plan.cols - 1), 1 / Math.max(1, plan.rows - 1));
  for (const t of tables) {
    if (t.position) continue;
    const taken = [...placed.values()];
    const gap = (s: Place) => Math.min(...taken.map((p) => Math.hypot(p.x - s.x, p.y - s.y)));
    const free = spots.find((s) => gap(s) > near * FLOOR_POSITION_MAX * 0.75);
    const best =
      free ?? spots.reduce((a, b) => (gap(b) > gap(a) ? b : a), spots[0] ?? { x: 0, y: 0 });
    placed.set(t.id, best);
  }
  return placed;
}

/** The room a table's centre can move in, so the table and its chairs stay on the floor. */
const travel = (plan: Pick<Plan, 'w' | 'd'>, s: Shape) => {
  const r = reach(s);
  return {
    left: r.x,
    top: r.y,
    w: Math.max(1, plan.w - r.x * 2),
    d: Math.max(1, plan.d - r.y * 2),
  };
};

/** The table's top-left corner on the floor, in the floor's pixels. */
export function tableCorner(plan: Pick<Plan, 'w' | 'd'>, s: Shape, p: Place): Place {
  const t = travel(plan, s);
  return {
    x: t.left + (p.x / FLOOR_POSITION_MAX) * t.w - s.w / 2,
    y: t.top + (p.y / FLOOR_POSITION_MAX) * t.d - s.d / 2,
  };
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** The place a table is at after the pointer moved by `dx`, `dy` on the screen. */
export function dragPlace(
  plan: Pick<Plan, 'w' | 'd'>,
  s: Shape,
  from: Place,
  dx: number,
  dy: number,
  scale: number,
): Place {
  const a = dx / scale;
  const b = dy / (scale * Math.cos(rad(TILT_DEG)));
  const cos = Math.cos(rad(TURN_DEG));
  const sin = Math.sin(rad(TURN_DEG));
  const t = travel(plan, s);
  return clampPlace({
    x: from.x + ((cos * a + sin * b) / t.w) * FLOOR_POSITION_MAX,
    y: from.y + ((-sin * a + cos * b) / t.d) * FLOOR_POSITION_MAX,
  });
}

/** The place after an arrow key, or null for any other key. */
export function keyPlace(from: Place, key: string, fine: boolean): Place | null {
  const step = fine ? 1 : KEY_STEP;
  const by: Record<string, Place> = {
    ArrowLeft: { x: -step, y: 0 },
    ArrowRight: { x: step, y: 0 },
    ArrowUp: { x: 0, y: -step },
    ArrowDown: { x: 0, y: step },
  };
  const d = by[key];
  return d ? clampPlace({ x: from.x + d.x, y: from.y + d.y }) : null;
}

/** How large the turned floor is on the screen at `scale`. */
export function screenSize(plan: Pick<Plan, 'w' | 'd'>, scale: number) {
  const cos = Math.cos(rad(TURN_DEG));
  const sin = Math.sin(rad(TURN_DEG));
  return {
    w: scale * (plan.w * cos + plan.d * sin),
    h: scale * Math.cos(rad(TILT_DEG)) * (plan.w * sin + plan.d * cos),
  };
}

/** The tallest the floor is drawn, so a whole floor is seen without scrolling the page. */
const MAX_HEIGHT = 560;

/** The scale that fits the floor in `width`; small screens scroll rather than shrink it away. */
export function fitScale(plan: Pick<Plan, 'w' | 'd'>, width: number): number {
  const full = screenSize(plan, 1);
  return Math.max(0.34, Math.min(1.1, (width - 24) / full.w, MAX_HEIGHT / full.h));
}

export type TableNote = { kind: 'order' | 'ready' | 'call' | 'bill'; text: string };

/** What needs someone at a table now: the notes on its sign. */
export function tableNotes(t: FloorTableDto): TableNote[] {
  const notes: TableNote[] = [];
  if (t.waiterCalled) notes.push({ kind: 'call', text: 'Waiter called' });
  if (t.status === 'bill_requested') notes.push({ kind: 'bill', text: 'Wants the bill' });
  if (t.orders.waiting > 0) {
    notes.push({
      kind: 'order',
      text: `${t.orders.waiting} new ${t.orders.waiting === 1 ? 'order' : 'orders'}`,
    });
  }
  if (t.orders.ready > 0) notes.push({ kind: 'ready', text: `${t.orders.ready} ready to serve` });
  return notes;
}

const VIEW_KEY = 'dinegrid.floor-view';
export type FloorViewMode = 'list' | '3d';

/** The view this device used last; the list where storage is off or empty. */
export function readFloorView(): FloorViewMode {
  try {
    return localStorage.getItem(VIEW_KEY) === '3d' ? '3d' : 'list';
  } catch {
    return 'list';
  }
}
export function saveFloorView(mode: FloorViewMode) {
  try {
    localStorage.setItem(VIEW_KEY, mode);
  } catch {
    // Private windows may refuse storage: the choice then lasts until the page is left.
  }
}
