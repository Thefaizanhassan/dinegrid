export const HANDS = ['rock', 'paper', 'scissors'] as const;
export type Hand = (typeof HANDS)[number];
export const HAND_ICON: Record<Hand, string> = { rock: '✊', paper: '✋', scissors: '✌️' };
const BEATS: Record<Hand, Hand> = { rock: 'scissors', paper: 'rock', scissors: 'paper' };

/** From the first player's side. */
export function rpsResult(a: Hand, b: Hand): 'win' | 'lose' | 'draw' {
  if (a === b) return 'draw';
  return BEATS[a] === b ? 'win' : 'lose';
}
