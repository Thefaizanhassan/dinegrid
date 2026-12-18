import type { FloorTableStatus } from '@dinegrid/shared';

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
};

export const SCENE_TABLES: readonly SceneTable[] = [
  { code: 'T1', x: 40, y: 40, w: 92, d: 92, seats: 4 },
  { code: 'T2', x: 214, y: 40, w: 92, d: 92, seats: 4 },
  { code: 'T3', x: 388, y: 40, w: 92, d: 92, seats: 4 },
  { code: 'T4', x: 40, y: 214, w: 92, d: 92, seats: 4 },
  { code: 'T5', x: 214, y: 214, w: 92, d: 92, seats: 2 },
  { code: 'T6', x: 388, y: 214, w: 92, d: 92, seats: 4 },
  { code: 'T7', x: 40, y: 388, w: 266, d: 92, seats: 8 },
  { code: 'T8', x: 388, y: 388, w: 92, d: 92, seats: 2 },
];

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
