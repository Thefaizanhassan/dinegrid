import type { FoodType } from '@dinegrid/shared';

const LABELS: Record<FoodType, string> = { veg: 'Veg', non_veg: 'Non-veg', egg: 'Egg' };

/** The familiar square veg (green), non-veg (brown) or egg (yellow) mark. */
export function FoodMark({ type }: { type: FoodType }) {
  return (
    <span
      className={`food-mark food-mark--${type}`}
      role="img"
      aria-label={LABELS[type]}
      title={LABELS[type]}
    />
  );
}
