import type { Rng } from './rng';

/**
 * Ludo on the usual 15×15 board: 52 squares round the board, each colour starting a quarter
 * further on, then 5 squares up its own home column and home. A token's progress is -1 in
 * its yard, 0–50 round the board (0 = its start square), 51–55 in its home column and 56
 * home. Rules: a 6 brings a token out; a 6, a capture or a token reaching home gives another
 * roll, but a third 6 in a row ends the turn; landing on another colour's token sends it back
 * to its yard, except on the start and star squares, which are safe; home needs the exact
 * number.
 */
export const COLOURS = ['red', 'green', 'yellow', 'blue'] as const;
export type Colour = (typeof COLOURS)[number];
export const COLOUR_NAMES: Record<Colour, string> = {
  red: 'Red',
  green: 'Green',
  yellow: 'Yellow',
  blue: 'Blue',
};
export const TOKENS = 4;
export const HOME = 56;
const RING = 52;
export const START: Record<Colour, number> = { red: 0, green: 13, yellow: 26, blue: 39 };
export const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

export type Seat = { colour: Colour; kind: 'human' | 'computer'; name: string };
export type LudoState = {
  seats: Seat[];
  tokens: Record<Colour, number[]>;
  turn: number;
  sixes: number;
  winner: Colour | null;
};

/** Seats for a number of players: two sit opposite each other. */
export function seatsFor(players: number, computers: number): Seat[] {
  const colours: Colour[] =
    players === 2 ? ['red', 'yellow'] : players === 3 ? ['red', 'green', 'yellow'] : [...COLOURS];
  const humans = players - computers;
  return colours.map((colour, i) => ({
    colour,
    kind: i < humans ? 'human' : 'computer',
    name: i < humans ? (humans === 1 ? 'You' : `Player ${i + 1}`) : 'Computer',
  }));
}

export function newLudo(seats: Seat[]): LudoState {
  const tokens = Object.fromEntries(COLOURS.map((c) => [c, Array<number>(TOKENS).fill(-1)]));
  return { seats, tokens: tokens as Record<Colour, number[]>, turn: 0, sixes: 0, winner: null };
}

/** The square round the board (0–51) for a progress, or null in the yard, column or home. */
export function ringOf(colour: Colour, progress: number): number | null {
  return progress < 0 || progress > 50 ? null : (START[colour] + progress) % RING;
}

export function current(s: LudoState): Seat {
  return s.seats[s.turn] ?? (s.seats[0] as Seat);
}

/** Which tokens can move this roll. */
export function movable(s: LudoState, colour: Colour, roll: number): number[] {
  return s.tokens[colour].flatMap((p, i) =>
    (p < 0 && roll === 6) || (p >= 0 && p < HOME && p + roll <= HOME) ? [i] : [],
  );
}

export type MoveResult = {
  state: LudoState;
  captured: { colour: Colour; token: number }[];
  home: boolean;
  again: boolean;
};

/** Moves one token, captures, and decides whose turn is next. */
export function move(s: LudoState, token: number, roll: number): MoveResult {
  const seat = current(s);
  const tokens = Object.fromEntries(COLOURS.map((c) => [c, [...s.tokens[c]]])) as Record<
    Colour,
    number[]
  >;
  const mine = tokens[seat.colour];
  const from = mine[token] ?? -1;
  const to = from < 0 ? 0 : from + roll;
  mine[token] = to;
  const captured: MoveResult['captured'] = [];
  const square = ringOf(seat.colour, to);
  if (square !== null && !SAFE.has(square)) {
    for (const other of s.seats) {
      if (other.colour === seat.colour) continue;
      tokens[other.colour].forEach((p, i) => {
        if (ringOf(other.colour, p) === square) {
          tokens[other.colour][i] = -1;
          captured.push({ colour: other.colour, token: i });
        }
      });
    }
  }
  const home = to === HOME;
  const won = mine.every((p) => p === HOME);
  const sixes = roll === 6 ? s.sixes + 1 : 0;
  const again = !won && ((roll === 6 && sixes < 3) || captured.length > 0 || home);
  const state: LudoState = {
    ...s,
    tokens,
    winner: won ? seat.colour : null,
    sixes: again ? sixes : 0,
    turn: won || again ? s.turn : (s.turn + 1) % s.seats.length,
  };
  return { state, captured, home, again };
}

/** No token can move: the turn passes (a third 6 always ends it). */
export function pass(s: LudoState): LudoState {
  return { ...s, sixes: 0, turn: (s.turn + 1) % s.seats.length };
}

/** A third 6 in a row ends the turn without moving. */
export function isThirdSix(s: LudoState, roll: number): boolean {
  return roll === 6 && s.sixes === 2;
}

/** The computer: capture, then reach home, then come out, then escape danger, else lead. */
export function computerPick(s: LudoState, roll: number, rng: Rng): number {
  const colour = current(s).colour;
  const options = movable(s, colour, roll);
  if (options.length === 0) return -1;
  const score = (t: number) => {
    const r = move(s, t, roll);
    const from = s.tokens[colour][t] ?? -1;
    const to = r.state.tokens[colour][t] ?? -1;
    let v = to / 10;
    if (r.captured.length) v += 100;
    if (r.home) v += 60;
    if (from < 0) v += 40;
    if (to > 50) v += 20;
    const sq = ringOf(colour, to);
    if (sq !== null && SAFE.has(sq)) v += 10;
    return v + rng() * 0.01;
  };
  return options.reduce((best, t) => (score(t) > score(best) ? t : best));
}

/** Board cells (row, column on 15×15) of the 52 squares, from Red's start, clockwise. */
export const RING_CELLS: readonly (readonly [number, number])[] = (() => {
  const cells: [number, number][] = [];
  const run = (r: number, c: number, dr: number, dc: number, n: number) => {
    for (let i = 0; i < n; i++) cells.push([r + dr * i, c + dc * i]);
  };
  run(6, 1, 0, 1, 5);
  run(5, 6, -1, 0, 6);
  run(0, 7, 0, 1, 2);
  run(1, 8, 1, 0, 5);
  run(6, 9, 0, 1, 6);
  run(7, 14, 1, 0, 2);
  run(8, 13, 0, -1, 5);
  run(9, 8, 1, 0, 6);
  run(14, 7, 0, -1, 2);
  run(13, 6, -1, 0, 5);
  run(8, 5, 0, -1, 6);
  run(7, 0, -1, 0, 2);
  return cells;
})();

/** Each colour's home column (5 squares) towards the centre. */
export const COLUMN_CELLS: Record<Colour, readonly (readonly [number, number])[]> = {
  red: [1, 2, 3, 4, 5].map((c) => [7, c] as const),
  green: [1, 2, 3, 4, 5].map((r) => [r, 7] as const),
  yellow: [13, 12, 11, 10, 9].map((c) => [7, c] as const),
  blue: [13, 12, 11, 10, 9].map((r) => [r, 7] as const),
};

/** Yard spots for each colour's four tokens. */
export const YARD_CELLS: Record<Colour, readonly (readonly [number, number])[]> = {
  red: [
    [1.5, 1.5],
    [1.5, 3.5],
    [3.5, 1.5],
    [3.5, 3.5],
  ],
  green: [
    [1.5, 10.5],
    [1.5, 12.5],
    [3.5, 10.5],
    [3.5, 12.5],
  ],
  yellow: [
    [10.5, 10.5],
    [10.5, 12.5],
    [12.5, 10.5],
    [12.5, 12.5],
  ],
  blue: [
    [10.5, 1.5],
    [10.5, 3.5],
    [12.5, 1.5],
    [12.5, 3.5],
  ],
};

const HOME_CELL: Record<Colour, readonly [number, number]> = {
  red: [7, 6.2],
  green: [6.2, 7],
  yellow: [7, 7.8],
  blue: [7.8, 7],
};

/** Where a token is drawn (row, column), for a progress. */
export function cellOf(colour: Colour, progress: number, token: number): readonly [number, number] {
  if (progress < 0) return YARD_CELLS[colour][token] ?? [0, 0];
  if (progress >= HOME) return HOME_CELL[colour];
  if (progress > 50) return COLUMN_CELLS[colour][progress - 51] ?? HOME_CELL[colour];
  return RING_CELLS[ringOf(colour, progress) ?? 0] ?? [0, 0];
}
