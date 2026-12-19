import { computeBill, type FloorTableStatus } from '@dinegrid/shared';

/**
 * Helpers for the public homepage's product scenes. The scenes are illustrations of real
 * DineGrid screens; these functions only decide what the animation shows at each step.
 */

/** A table on the hero's floor plate, in pixels of the plate (520 × 520). */
export type SceneTable = {
  code: string;
  x: number;
  y: number;
  w: number;
  d: number;
  seats: number;
  /** Round two- and four-tops read as a café floor; long tables as a family table. */
  shape: 'square' | 'round';
};

export const SCENE_TABLES: readonly SceneTable[] = [
  { code: 'T1', x: 52, y: 52, w: 80, d: 80, seats: 4, shape: 'square' },
  { code: 'T2', x: 220, y: 52, w: 80, d: 80, seats: 4, shape: 'square' },
  { code: 'T3', x: 392, y: 56, w: 72, d: 72, seats: 2, shape: 'round' },
  { code: 'T4', x: 52, y: 220, w: 80, d: 80, seats: 4, shape: 'square' },
  { code: 'T5', x: 224, y: 224, w: 72, d: 72, seats: 4, shape: 'round' },
  { code: 'T6', x: 388, y: 220, w: 80, d: 80, seats: 4, shape: 'square' },
  { code: 'T7', x: 52, y: 392, w: 248, d: 76, seats: 8, shape: 'square' },
  { code: 'T8', x: 392, y: 396, w: 72, d: 72, seats: 2, shape: 'round' },
];

/** Where a chair stands: its centre relative to the table's top-left, and the way it faces. */
export type ScenePlace = {
  x: number;
  y: number;
  /** Degrees the chair is turned; 0 faces south (its back to the north). */
  turn: number;
};
 
/** How far a chair's centre sits outside the table's edge, in plate pixels. */
export const CHAIR_GAP = 16;
 
/**
 * Chairs around a table, spread evenly: round tables on a circle; rectangular ones along
 * the long sides first, with one at each end when the table is long and seats six or more.
 * Every chair faces the table.
 */
export function chairPlaces(t: Pick<SceneTable, 'w' | 'd' | 'seats' | 'shape'>): ScenePlace[] {
  if (t.seats <= 0) return [];
  if (t.shape === 'round') {
    const r = Math.max(t.w, t.d) / 2 + CHAIR_GAP;
    return Array.from({ length: t.seats }, (_, i) => {
      // Start at the north and go round; two seats face each other north and south.
      const turn = (360 / t.seats) * i + (t.seats === 4 ? 45 : 0);
      const rad = (turn * Math.PI) / 180;
      return {
        x: t.w / 2 + Math.sin(rad) * r,
        y: t.d / 2 - Math.cos(rad) * r,
        turn: (turn + 360) % 360,
      };
    });
  }
  const square = t.w === t.d;
  const ends = square ? (t.seats >= 4 ? 2 : 0) : t.seats >= 6 ? 2 : 0;
  const along = t.seats - ends;
  const north = Math.ceil(along / 2);
  const south = along - north;
  const side = (n: number, y: number, turn: number) =>
    Array.from({ length: n }, (_, i) => ({ x: ((i + 0.5) / n) * t.w, y, turn }));
  return [
    ...side(square && ends ? 1 : north, -CHAIR_GAP, 0),
    ...(ends ? [{ x: t.w + CHAIR_GAP, y: t.d / 2, turn: 90 }] : []),
    ...side(square && ends ? 1 : south, t.d + CHAIR_GAP, 180),
    ...(ends ? [{ x: -CHAIR_GAP, y: t.d / 2, turn: 270 }] : []),
  ];
}

/** The life of a table during service, as the floor view shows it. */
export const SCENE_CYCLE: readonly FloorTableStatus[] = [
  'free',
  'seated',
  'ordered',
  'ordered',
  'served',
  'served',
  'bill_requested',
  'closed',
];

/** Each table starts at a different point of the cycle, so the floor looks like a service. */
const OFFSETS = [2, 5, 0, 4, 1, 6, 3, 7];

/** Every table's status at animation step `step` (0, 1, 2, …). */
export function sceneStatuses(step: number): FloorTableStatus[] {
  return SCENE_TABLES.map((_, i) => {
    const at = (step + (OFFSETS[i] ?? 0)) % SCENE_CYCLE.length;
    return SCENE_CYCLE[at] ?? 'free';
  });
}

/** Statuses only move one table at a time: the table that changed at `step`. */
export function changedTable(step: number): number | null {
  if (step === 0) return null;
  const before = sceneStatuses(step - 1);
  const now = sceneStatuses(step);
  const index = now.findIndex((s, i) => s !== before[i]);
  return index === -1 ? null : index;
}

/**
 * How far an element has travelled through the viewport: 0 when its top reaches the bottom
 * of the screen, 1 when its bottom leaves the top. Drives the scroll-linked 3D tilts.
 */
export function scrollProgress(top: number, height: number, viewport: number): number {
  const total = viewport + height;
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, (viewport - top) / total));
}

// ---------------------------------------------------------------- the billing illustration
 
/** The lines on the homepage's example bill (the same dishes and prices as its phone menu). */
export const RECEIPT_LINES = [
  { qty: 2, name: 'Paneer Tikka (Half)', unitMinor: 18_000 },
  { qty: 1, name: 'Chicken Wings', unitMinor: 24_000 },
  { qty: 3, name: 'Mango Lassi', unitMinor: 9_900 },
] as const;
 
/** GST on the example bill: 5 %, the usual rate for restaurant service. */
export const RECEIPT_GST_BPS = 500;
 
/**
 * The example bill worked out by DineGrid's own bill engine, so the illustration shows what a
 * real bill would print, and its split in two payments (UPI first, the rest in cash).
 */
export function receiptBill() {
  const totals = computeBill({
    lines: RECEIPT_LINES.map((l) => ({
      amountMinor: l.qty * l.unitMinor,
      taxRateBps: RECEIPT_GST_BPS,
    })),
    discount: null,
    serviceChargeBps: 0,
  });
  const upiMinor = Math.ceil(totals.totalMinor / 200) * 100;
  return { totals, payments: { upiMinor, cashMinor: totals.totalMinor - upiMinor } };
}