import type { FloorTableDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import {
  clampPlace,
  dragPlace,
  floorPlan,
  keyPlace,
  placeTables,
  screenSize,
  tableCorner,
  tableNotes,
  tableShape,
  TILT_DEG,
  TURN_DEG,
} from './floor3d';
import { chairPlaces } from './home';

describe('the 3D floor', () => {
  it('draws round, square and long tables with a chair for every seat', () => {
    expect(tableShape(2).shape).toBe('round');
    expect(tableShape(3).shape).toBe('round');
    expect(tableShape(4)).toMatchObject({ w: 80, d: 80, shape: 'square' });
    const six = tableShape(6);
    expect(six.w).toBeGreaterThan(six.d);
    for (let seats = 1; seats <= 50; seats++) {
      expect(chairPlaces(tableShape(seats))).toHaveLength(seats);
    }
  });

  it('lays tables without a place out in a grid, each on its own spot', () => {
    for (const n of [1, 2, 5, 12, 30]) {
      const plan = floorPlan(Array.from({ length: n }, () => tableShape(4)));
      const tables = Array.from({ length: n }, (_, i) => ({ id: `t${i}`, position: null }));
      const places = [...placeTables(tables, plan).values()];
      expect(new Set(places.map((p) => `${p.x},${p.y}`)).size).toBe(n);
    }
  });

  it('keeps saved places and puts a new table on a free spot', () => {
    const plan = floorPlan([tableShape(4), tableShape(4)]);
    const places = placeTables(
      [
        { id: 'a', position: { x: 0, y: 0 } },
        { id: 'b', position: null },
      ],
      plan,
    );
    expect(places.get('a')).toEqual({ x: 0, y: 0 });
    expect(places.get('b')).toEqual({ x: 1000, y: 0 });
  });

  it('keeps every table and its chairs on the floor', () => {
    const plan = floorPlan([tableShape(8), tableShape(2)]);
    for (const seats of [2, 8]) {
      const s = tableShape(seats);
      for (const p of [
        { x: 0, y: 0 },
        { x: 1000, y: 1000 },
      ]) {
        const c = tableCorner(plan, s, p);
        expect(c.x).toBeGreaterThan(16);
        expect(c.y).toBeGreaterThan(16);
        expect(c.x + s.w).toBeLessThan(plan.w - 16);
        expect(c.y + s.d).toBeLessThan(plan.d - 16);
      }
    }
    expect(clampPlace({ x: -5, y: 1200.4 })).toEqual({ x: 0, y: 1000 });
  });

  it('moves a table exactly as far as the pointer', () => {
    const s = tableShape(4);
    const plan = { w: 900, d: 700 };
    const from = { x: 500, y: 500 };
    const to = dragPlace(plan, s, from, 40, 25, 0.8);
    const a = tableCorner(plan, s, from);
    const b = tableCorner(plan, s, to);
    // Project the move back to the screen the way the CSS does.
    const [cos, sin] = [Math.cos((TURN_DEG * Math.PI) / 180), Math.sin((TURN_DEG * Math.PI) / 180)];
    const [mx, my] = [b.x - a.x, b.y - a.y];
    expect(0.8 * (cos * mx - sin * my)).toBeCloseTo(40, -0.5);
    expect(0.8 * Math.cos((TILT_DEG * Math.PI) / 180) * (sin * mx + cos * my)).toBeCloseTo(
      25,
      -0.5,
    );
    expect(dragPlace(plan, s, from, 9999, 0, 1).x).toBe(1000);
  });

  it('moves with the arrow keys, by less with Shift', () => {
    expect(keyPlace({ x: 500, y: 500 }, 'ArrowRight', false)).toEqual({ x: 525, y: 500 });
    expect(keyPlace({ x: 500, y: 500 }, 'ArrowUp', true)).toEqual({ x: 500, y: 499 });
    expect(keyPlace({ x: 0, y: 0 }, 'ArrowLeft', false)).toEqual({ x: 0, y: 0 });
    expect(keyPlace({ x: 0, y: 0 }, 'Enter', false)).toBeNull();
  });

  it('knows its size on the screen', () => {
    expect(screenSize({ w: 100, d: 0 }, 1).w).toBeCloseTo(
      100 * Math.cos((TURN_DEG * Math.PI) / 180),
    );
  });

  it('notes what needs someone at the table', () => {
    const t: FloorTableDto = {
      table: { id: 't', code: 'T1', seats: 4, position: null },
      status: 'bill_requested',
      sitting: null,
      waiter: null,
      waiterCalled: true,
      orders: { waiting: 1, in_kitchen: 3, ready: 2, served: 0 },
      closedAt: null,
      freeAt: null,
    };
    expect(tableNotes(t).map((n) => n.text)).toEqual([
      'Waiter called',
      'Wants the bill',
      '1 new order',
      '2 ready to serve',
    ]);
  });
});
