import { describe, expect, it } from 'vitest';
import { laddersMove, LADDERS, SNAKES, squareCell } from './ladders';
import {
  cellOf,
  COLUMN_CELLS,
  computerPick,
  HOME,
  isThirdSix,
  move,
  movable,
  newLudo,
  RING_CELLS,
  ringOf,
  seatsFor,
  type LudoState,
} from './ludo';
import { deal } from './memory';
import { canMove, newGrid, slide, slideLine } from './merge';
import { bankOf, quizRound, QUIZ_CATEGORIES, type QuizCategory } from './quiz';
import { seeded } from './rng';
import { rpsResult } from './rps';
import { newSnake, step, turn } from './snake';
import { computerMove, outcome, type Cell } from './tictactoe';

const rng = seeded(42);

describe('tic-tac-toe', () => {
  const b = (s: string): Cell[] => [...s].map((c) => (c === '.' ? null : (c as 'X' | 'O')));
  it('finds a line, a draw or neither', () => {
    expect(outcome(b('XXX......'))).toEqual({ winner: 'X', line: [0, 1, 2] });
    expect(outcome(b('XOXXOOOXX'))).toEqual({ winner: 'draw' });
    expect(outcome(b('X........'))).toBeNull();
  });
  it('medium and hard win or block; hard never loses to itself', () => {
    expect(computerMove(b('OO.XX....'), 'O', 'medium', rng)).toBe(2);
    expect(computerMove(b('XX.O.....'), 'O', 'hard', rng)).toBe(2);
    for (let game = 0; game < 5; game++) {
      const board: Cell[] = Array(9).fill(null);
      let m: 'X' | 'O' = 'X';
      while (!outcome(board)) {
        board[computerMove(board, m, 'hard', rng)] = m;
        m = m === 'X' ? 'O' : 'X';
      }
      expect(outcome(board)).toEqual({ winner: 'draw' });
    }
  });
});

describe('rock paper scissors', () => {
  it('rock blunts scissors, paper wraps rock, scissors cut paper', () => {
    expect(rpsResult('rock', 'scissors')).toBe('win');
    expect(rpsResult('rock', 'paper')).toBe('lose');
    expect(rpsResult('scissors', 'paper')).toBe('win');
    expect(rpsResult('paper', 'paper')).toBe('draw');
  });
});

describe('memory match', () => {
  it('deals each food twice', () => {
    for (const level of ['easy', 'medium', 'hard'] as const) {
      const cards = deal(level, rng);
      const counts = new Map<string, number>();
      for (const c of cards) counts.set(c.food, (counts.get(c.food) ?? 0) + 1);
      expect([...counts.values()].every((n) => n === 2)).toBe(true);
      expect(cards).toHaveLength({ easy: 12, medium: 16, hard: 24 }[level]);
    }
  });
});

describe('snake', () => {
  it('moves, refuses to reverse, eats and grows, and ends on a wall or itself', () => {
    let s = newSnake(rng);
    expect(turn('right', 'left')).toBe('right');
    const head = s.body[0]!;
    s = { ...s, food: { x: head.x + 1, y: head.y } };
    s = step(s, 'right', rng);
    expect(s.body).toHaveLength(4);
    expect(s.score).toBe(1);
    s = { ...s, food: { x: 0, y: 0 } };
    for (let i = 0; i < 20 && !s.over; i++) s = step(s, 'right', rng);
    expect(s.over).toBe(true);
    const loop = {
      body: [
        { x: 5, y: 5 },
        { x: 5, y: 6 },
        { x: 6, y: 6 },
        { x: 6, y: 5 },
        { x: 6, y: 4 },
      ],
      dir: 'up' as const,
      food: { x: 0, y: 0 },
      score: 0,
      over: false,
    };
    expect(step(loop, 'right', rng).over).toBe(true);
  });
});

describe('merge kitchen', () => {
  it('slides, merges each tile once and scores', () => {
    expect(slideLine([1, 1, 1, 1])).toEqual({ line: [2, 2, 0, 0], gained: 8 });
    expect(slideLine([0, 2, 0, 2])).toEqual({ line: [3, 0, 0, 0], gained: 8 });
    expect(slideLine([2, 1, 1, 0])).toEqual({ line: [2, 2, 0, 0], gained: 4 });
    const g = [1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(slide(g, 'right').grid.slice(0, 4)).toEqual([0, 0, 0, 2]);
    expect(slide(g, 'down').grid[12]).toBe(1);
    expect(newGrid(rng).filter((v) => v > 0)).toHaveLength(2);
    const stuck = [1, 2, 1, 2, 2, 1, 2, 1, 1, 2, 1, 2, 2, 1, 2, 1];
    expect(canMove(stuck)).toBe(false);
  });
});

describe('snakes and ladders', () => {
  it('climbs, slides, and needs the exact roll for 100', () => {
    expect(laddersMove(0, 3)).toEqual({ path: [1, 2, 3], to: 22 });
    expect(laddersMove(25, 2).to).toBe(7);
    expect(laddersMove(97, 4)).toEqual({ path: [], to: 97 });
    expect(laddersMove(97, 3).to).toBe(100);
    expect(squareCell(1)).toEqual({ row: 9, col: 0 });
    expect(squareCell(11)).toEqual({ row: 8, col: 9 });
    expect(squareCell(100)).toEqual({ row: 0, col: 0 });
    for (const [a, b] of Object.entries(LADDERS)) expect(b).toBeGreaterThan(Number(a));
    for (const [a, b] of Object.entries(SNAKES)) expect(b).toBeLessThan(Number(a));
  });
});

describe('ludo', () => {
  const two = () => newLudo(seatsFor(2, 1));
  it('lays out 52 distinct squares and four columns', () => {
    expect(new Set(RING_CELLS.map(([r, c]) => `${r},${c}`)).size).toBe(52);
    expect(RING_CELLS[13]).toEqual([1, 8]);
    expect(RING_CELLS[26]).toEqual([8, 13]);
    expect(RING_CELLS[39]).toEqual([13, 6]);
    // Each colour's last square on the ring sits next to its column.
    expect(cellOf('red', 50, 0)).toEqual([7, 0]);
    expect(COLUMN_CELLS.red[0]).toEqual([7, 1]);
    expect(cellOf('green', 50, 0)).toEqual([0, 7]);
    expect(ringOf('yellow', 0)).toBe(26);
  });
  it('needs a 6 to come out and the exact number to get home', () => {
    const s = two();
    expect(movable(s, 'red', 5)).toEqual([]);
    expect(movable(s, 'red', 6)).toEqual([0, 1, 2, 3]);
    const near: LudoState = { ...s, tokens: { ...s.tokens, red: [54, -1, -1, -1] } };
    expect(movable(near, 'red', 3)).toEqual([]);
    const r = move(near, 0, 2);
    expect(r.state.tokens.red[0]).toBe(HOME);
    expect(r.home).toBe(true);
    expect(r.again).toBe(true);
  });
  it('a 6 rolls again, but not a third; other numbers pass the turn', () => {
    let s = two();
    s = move(s, 0, 6).state;
    expect(s.turn).toBe(0);
    s = move(s, 0, 6).state;
    expect(s.turn).toBe(0);
    expect(isThirdSix(s, 6)).toBe(true);
    s = move(s, 0, 3).state;
    expect(s.turn).toBe(1);
  });
  it('captures off safe squares only, and wins with four home', () => {
    const s = two();
    // Red at ring 30 (progress 30); yellow lands there from progress 3 (ring 29) with 1.
    const at: LudoState = {
      ...s,
      turn: 1,
      tokens: { ...s.tokens, red: [30, -1, -1, -1], yellow: [3, -1, -1, -1] },
    };
    const r = move(at, 0, 1);
    expect(r.captured).toEqual([{ colour: 'red', token: 0 }]);
    expect(r.state.tokens.red[0]).toBe(-1);
    expect(r.again).toBe(true);
    // Ring 34 is a star: no capture.
    const safe: LudoState = { ...at, tokens: { ...at.tokens, red: [34, -1, -1, -1] } };
    expect(move(safe, 0, 5).captured).toEqual([]);
    const last: LudoState = { ...s, tokens: { ...s.tokens, red: [HOME, HOME, HOME, 55] } };
    expect(move(last, 3, 1).state.winner).toBe('red');
  });
  it('the computer prefers a capture', () => {
    const s = two();
    const at: LudoState = {
      ...s,
      turn: 1,
      tokens: { ...s.tokens, red: [30, -1, -1, -1], yellow: [3, 10, -1, -1] },
    };
    expect(computerPick(at, 1, rng)).toBe(0);
  });
  it('seats 2 opposite, 3 or 4', () => {
    expect(seatsFor(2, 1).map((x) => [x.colour, x.kind])).toEqual([
      ['red', 'human'],
      ['yellow', 'computer'],
    ]);
    expect(seatsFor(4, 0)).toHaveLength(4);
    expect(seatsFor(3, 0).map((x) => x.name)).toEqual(['Player 1', 'Player 2', 'Player 3']);
  });
});

describe('quiz', () => {
  it('five questions, four options each, the answer among them, no repeats', () => {
    for (const c of Object.keys(QUIZ_CATEGORIES) as QuizCategory[]) {
      const round = quizRound(c, rng);
      expect(round).toHaveLength(5);
      expect(new Set(round.map((q) => q.question)).size).toBe(5);
      for (const q of round) {
        expect(q.options).toHaveLength(4);
        expect(q.options).toContain(q.answer);
        expect(new Set(q.options).size).toBe(4);
      }
      expect(bankOf(c).length).toBeGreaterThanOrEqual(8);
    }
  });
});
