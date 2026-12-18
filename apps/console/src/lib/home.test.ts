import { FLOOR_TABLE_STATUSES } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { changedTable, SCENE_CYCLE, SCENE_TABLES, sceneStatuses, scrollProgress } from './home';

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
