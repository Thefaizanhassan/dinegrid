import { pick, type Rng } from './rng';

export type Mark = 'X' | 'O';
export type Cell = Mark | null;
export type Level = 'easy' | 'medium' | 'hard';

export const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
] as const;

export type Outcome = { winner: Mark; line: readonly number[] } | { winner: 'draw' } | null;

export function outcome(board: readonly Cell[]): Outcome {
  for (const line of LINES) {
    const m = board[line[0]];
    if (m && m === board[line[1]] && m === board[line[2]]) return { winner: m, line };
  }
  return board.every((c) => c !== null) ? { winner: 'draw' } : null;
}

const other = (m: Mark): Mark => (m === 'X' ? 'O' : 'X');
const empties = (b: readonly Cell[]) => b.flatMap((c, i) => (c === null ? [i] : []));

/** Score for `me`: +10 win, -10 loss, 0 draw, sooner wins score higher. */
function minimax(board: Cell[], turn: Mark, me: Mark, depth: number): number {
  const o = outcome(board);
  if (o) return o.winner === 'draw' ? 0 : o.winner === me ? 10 - depth : depth - 10;
  const scores = empties(board).map((i) => {
    board[i] = turn;
    const s = minimax(board, other(turn), me, depth + 1);
    board[i] = null;
    return s;
  });
  return turn === me ? Math.max(...scores) : Math.min(...scores);
}

/** A move that completes a line for `m`, if there is one. */
function finishing(board: readonly Cell[], m: Mark): number | undefined {
  return empties(board).find((i) => {
    const next = [...board];
    next[i] = m;
    return outcome(next)?.winner === m;
  });
}

/** The computer's move: easy is random, medium wins or blocks, hard never loses. */
export function computerMove(board: readonly Cell[], me: Mark, level: Level, rng: Rng): number {
  const free = empties(board);
  if (free.length === 0) return -1;
  if (level === 'easy') return pick(free, rng) ?? -1;
  if (level === 'medium') {
    return finishing(board, me) ?? finishing(board, other(me)) ?? pick(free, rng) ?? -1;
  }
  const work = [...board];
  let best = -Infinity;
  let moves: number[] = [];
  for (const i of free) {
    work[i] = me;
    const s = minimax(work, other(me), me, 1);
    work[i] = null;
    if (s > best) [best, moves] = [s, [i]];
    else if (s === best) moves.push(i);
  }
  return pick(moves, rng) ?? -1;
}
