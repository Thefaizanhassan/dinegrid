import type { FoodType } from '@dinegrid/shared';
import { FOOD_TYPE_LABELS } from '../lib/menu';

/** The familiar square-and-dot mark: green veg, brown non-veg, yellow egg. */
export function FoodMark({ type }: { type: FoodType | null }) {
  // An unmatched platform dish may come without a type (D-215): show nothing rather than guess.
  if (type === null) return null;
  const label = FOOD_TYPE_LABELS[type];
  return (
    <span className={`food-mark food-mark--${type}`} role="img" aria-label={label} title={label} />
  );
}
