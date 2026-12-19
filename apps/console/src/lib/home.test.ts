import { FLOOR_TABLE_STATUSES } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import {
  CHAIR_GAP,
  chairPlaces,
  changedTable,
  RECEIPT_LINES,
  receiptBill,
  SCENE_CYCLE,
  SCENE_TABLES,
  sceneStatuses,
  scrollProgress,
} from './home';

describe('the hero floor animation', () => {
  it('gives every table a real floor status and walks each through the service', () => {
    for (let step = 0; step < SCENE_CYCLE.length * 2; step++) {
      const statuses = sceneStatuses(step);
      expect(statuses).toHaveLength(SCENE_TABLES.length);
      for (const s of statuses) expect(FLOOR_TABLE_STATUSES).toContain(s);
    }
    // After one full cycle the floor is back where it started.
    expect(sceneStatuses(SCENE_CYCLE.length)).toEqual(sceneStatuses(0));
    // Every status of the floor view appears in the cycle.
    expect(new Set(SCENE_CYCLE)).toEqual(new Set(FLOOR_TABLE_STATUSES));
  });

  it('shows a variety of states at once, and tables stay inside the plate', () => {
    expect(new Set(sceneStatuses(0)).size).toBeGreaterThanOrEqual(5);
    for (const t of SCENE_TABLES) {
      expect(t.x + t.w).toBeLessThanOrEqual(520);
      expect(t.y + t.d).toBeLessThanOrEqual(520);
    }
    expect(changedTable(0)).toBeNull();
    expect(changedTable(1)).not.toBeNull();
  });
});

describe('scrollProgress', () => {
  it('runs from 0 as the element enters to 1 as it leaves', () => {
    expect(scrollProgress(800, 400, 800)).toBe(0);
    expect(scrollProgress(1200, 400, 800)).toBe(0);
    expect(scrollProgress(200, 400, 800)).toBe(0.5);
    expect(scrollProgress(-400, 400, 800)).toBe(1);
    expect(scrollProgress(-900, 400, 800)).toBe(1);
  });
});

describe('chairPlaces', () => {
  it('seats every guest around the table, facing it, without leaving the plate', () => {
    for (const t of SCENE_TABLES) {
      const places = chairPlaces(t);
      expect(places, t.code).toHaveLength(t.seats);
      for (const p of places) {
        expect(t.x + p.x - 12).toBeGreaterThanOrEqual(0);
        expect(t.y + p.y - 12).toBeGreaterThanOrEqual(0);
        expect(t.x + p.x + 12).toBeLessThanOrEqual(520);
        expect(t.y + p.y + 12).toBeLessThanOrEqual(520);
      }
    }
  });
 
  it('puts one chair on each side of a square four-top and spreads a long table', () => {
    expect(chairPlaces({ w: 80, d: 80, seats: 4, shape: 'square' })).toEqual([
      { x: 40, y: -CHAIR_GAP, turn: 0 },
      { x: 80 + CHAIR_GAP, y: 40, turn: 90 },
      { x: 40, y: 80 + CHAIR_GAP, turn: 180 },
      { x: -CHAIR_GAP, y: 40, turn: 270 },
    ]);
    const long = chairPlaces({ w: 240, d: 80, seats: 8, shape: 'square' });
    expect(long.map((p) => p.turn)).toEqual([0, 0, 0, 90, 180, 180, 180, 270]);
    expect(long.slice(0, 3).map((p) => p.x)).toEqual([40, 120, 200]);
    const two = chairPlaces({ w: 72, d: 72, seats: 2, shape: 'round' });
    expect(two.map((p) => [Math.round(p.x), Math.round(p.y), p.turn])).toEqual([
      [36, -CHAIR_GAP, 0],
      [36, 72 + CHAIR_GAP, 180],
    ]);
    expect(chairPlaces({ w: 80, d: 80, seats: 0, shape: 'square' })).toEqual([]);
  });
});
 
describe('the example bill', () => {
  it('is worked out by the bill engine and its two payments cover it exactly', () => {
    const { totals, payments } = receiptBill();
    const lines = RECEIPT_LINES.reduce((sum, l) => sum + l.qty * l.unitMinor, 0);
    expect(totals.subtotalMinor).toBe(lines);
    expect(totals.cgstMinor).toBe(totals.sgstMinor);
    expect(totals.totalMinor % 100).toBe(0);
    expect(totals.totalMinor).toBe(totals.subtotalMinor + totals.taxMinor + totals.roundOffMinor);
    expect(payments.upiMinor + payments.cashMinor).toBe(totals.totalMinor);
    expect(payments.upiMinor % 100).toBe(0);
    expect(payments.cashMinor).toBeGreaterThan(0);
  });
});