import { shuffle, type Rng } from './rng';

export const FOODS = [
  '🍕',
  '🍔',
  '☕',
  '🍦',
  '🍩',
  '🌮',
  '🍜',
  '🥗',
  '🍣',
  '🥐',
  '🧁',
  '🍉',
] as const;
export const MEMORY_LEVELS = {
  easy: { pairs: 6, columns: 3 },
  medium: { pairs: 8, columns: 4 },
  hard: { pairs: 12, columns: 4 },
} as const;
export type MemoryLevel = keyof typeof MEMORY_LEVELS;

export type MemoryCard = { id: number; food: string };

/** Pairs of food cards, shuffled. */
export function deal(level: MemoryLevel, rng: Rng): MemoryCard[] {
  const foods = shuffle(FOODS, rng).slice(0, MEMORY_LEVELS[level].pairs);
  return shuffle([...foods, ...foods], rng).map((food, id) => ({ id, food }));
}
