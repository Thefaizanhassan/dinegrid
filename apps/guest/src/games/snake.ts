import type { Rng } from './rng';

export type Point = { x: number; y: number };
export type Dir = 'up' | 'down' | 'left' | 'right';
export const SNAKE_SIZE = 15;
const STEP: Record<Dir, Point> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};
const OPPOSITE: Record<Dir, Dir> = { up: 'down', down: 'up', left: 'right', right: 'left' };

export type SnakeState = {
  body: Point[];
  dir: Dir;
  food: Point;
  score: number;
  over: boolean;
};

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

export function placeFood(body: readonly Point[], rng: Rng, size = SNAKE_SIZE): Point {
  const free: Point[] = [];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      if (!body.some((p) => p.x === x && p.y === y)) free.push({ x, y });
  return free[Math.floor(rng() * free.length)] ?? { x: 0, y: 0 };
}

export function newSnake(rng: Rng, size = SNAKE_SIZE): SnakeState {
  const mid = Math.floor(size / 2);
  const body = [
    { x: mid, y: mid },
    { x: mid - 1, y: mid },
    { x: mid - 2, y: mid },
  ];
  return { body, dir: 'right', food: placeFood(body, rng, size), score: 0, over: false };
}

/** A turn straight back into the body is ignored. */
export function turn(current: Dir, wanted: Dir): Dir {
  return OPPOSITE[current] === wanted ? current : wanted;
}

/** One tick: move, eat and grow, or end on a wall or the body. */
export function step(s: SnakeState, dir: Dir, rng: Rng, size = SNAKE_SIZE): SnakeState {
  if (s.over) return s;
  const d = turn(s.dir, dir);
  const head = s.body[0] ?? { x: 0, y: 0 };
  const next = { x: head.x + STEP[d].x, y: head.y + STEP[d].y };
  const eats = same(next, s.food);
  const body = eats ? s.body : s.body.slice(0, -1);
  const hit =
    next.x < 0 || next.y < 0 || next.x >= size || next.y >= size || body.some((p) => same(p, next));
  if (hit) return { ...s, dir: d, over: true };
  const grown = [next, ...body];
  return {
    body: grown,
    dir: d,
    food: eats ? placeFood(grown, rng, size) : s.food,
    score: s.score + (eats ? 1 : 0),
    over: false,
  };
}
