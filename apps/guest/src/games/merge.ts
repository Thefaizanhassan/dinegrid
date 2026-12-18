import type { Rng } from './rng';

/**
 * Merge Kitchen: a sliding-tile merge puzzle on a 4×4 grid. Two equal dishes merge into the
 * next one up the menu. Cells hold a level (0 = empty); a merge into level n scores 2^n.
 */
export const DISHES = ['🌾', '🥚', '🧀', '🥟', '🌮', '🍔', '🍕', '🍜', '🍛', '🎂', '👑'] as const;
export const MERGE_SIZE = 4;
export type Grid = number[];
export type Move = 'up' | 'down' | 'left' | 'right';

/** Indices of each line, read in the direction the tiles slide towards. */
function lines(move: Move, n = MERGE_SIZE): number[][] {
  const out: number[][] = [];
  for (let a = 0; a < n; a++) {
    const line: number[] = [];
    for (let b = 0; b < n; b++) {
      if (move === 'left') line.push(a * n + b);
      if (move === 'right') line.push(a * n + (n - 1 - b));
      if (move === 'up') line.push(b * n + a);
      if (move === 'down') line.push((n - 1 - b) * n + a);
    }
    out.push(line);
  }
  return out;
}

/** Slides one line towards its start; each tile merges at most once. */
export function slideLine(values: readonly number[]): { line: number[]; gained: number } {
  const tiles = values.filter((v) => v > 0);
  const line: number[] = [];
  let gained = 0;
  for (let i = 0; i < tiles.length; i++) {
    const v = tiles[i] ?? 0;
    if (v === tiles[i + 1]) {
      line.push(v + 1);
      gained += 2 ** (v + 1);
      i++;
    } else line.push(v);
  }
  while (line.length < values.length) line.push(0);
  return { line, gained };
}

export function slide(grid: Grid, move: Move): { grid: Grid; moved: boolean; gained: number } {
  const next = [...grid];
  let gained = 0;
  for (const idx of lines(move)) {
    const r = slideLine(idx.map((i) => grid[i] ?? 0));
    gained += r.gained;
    idx.forEach((i, k) => (next[i] = r.line[k] ?? 0));
  }
  return { grid: next, moved: next.some((v, i) => v !== grid[i]), gained };
}

/** Puts a new tile (level 1, sometimes 2) on a random empty cell. */
export function spawn(grid: Grid, rng: Rng): Grid {
  const free = grid.flatMap((v, i) => (v === 0 ? [i] : []));
  const at = free[Math.floor(rng() * free.length)];
  if (at === undefined) return grid;
  const next = [...grid];
  next[at] = rng() < 0.9 ? 1 : 2;
  return next;
}

export function newGrid(rng: Rng): Grid {
  return spawn(spawn(Array<number>(MERGE_SIZE * MERGE_SIZE).fill(0), rng), rng);
}

export function canMove(grid: Grid): boolean {
  return (['up', 'down', 'left', 'right'] as const).some((m) => slide(grid, m).moved);
}
