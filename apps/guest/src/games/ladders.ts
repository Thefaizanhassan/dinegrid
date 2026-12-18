/**
 * Snakes and ladders on a 10×10 board numbered 1–100 in alternating rows from the bottom.
 * A ladder's foot takes a counter up to its top; a snake's head takes it down to its tail.
 * Square 100 needs the exact number: a roll that would pass it leaves the counter where it is.
 */
export const LADDERS: Record<number, number> = { 3: 22, 8: 30, 28: 55, 46: 66, 58: 77, 71: 92 };
export const SNAKES: Record<number, number> = {
  27: 7,
  40: 18,
  54: 34,
  69: 49,
  87: 57,
  95: 75,
  99: 80,
};
export const LAST = 100;

/** Where a roll ends: the squares walked, then the slide (if any). */
export function laddersMove(from: number, roll: number): { path: number[]; to: number } {
  if (from + roll > LAST) return { path: [], to: from };
  const path: number[] = [];
  for (let i = 1; i <= roll; i++) path.push(from + i);
  const landed = from + roll;
  const to = LADDERS[landed] ?? SNAKES[landed] ?? landed;
  return { path, to };
}

/** Row and column (0 = top, 0 = left) of a square, boustrophedon from the bottom left. */
export function squareCell(square: number): { row: number; col: number } {
  const i = square - 1;
  const fromBottom = Math.floor(i / 10);
  const along = i % 10;
  return { row: 9 - fromBottom, col: fromBottom % 2 === 0 ? along : 9 - along };
}
