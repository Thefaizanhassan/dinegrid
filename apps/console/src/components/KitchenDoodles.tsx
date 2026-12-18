/**
 * Faint line drawings of food and kitchen tools scattered behind the sign-in screens
 * (owner request). Inline SVG, decorative only (`aria-hidden`), no image files.
 */
const DOODLES: Record<string, string> = {
  hat: 'M14 30c-5 0-8-4-8-8s4-8 9-7c1-5 5-8 9-8s8 3 9 8c5-1 9 3 9 7s-3 8-8 8v10H14z M14 34h20',
  whisk:
    'M24 4v14 M24 18c-6 0-9 10-6 18 2 5 10 5 12 0 3-8 0-18-6-18z M24 18c-2 7-2 15 0 23 M24 18c2 7 2 15 0 23',
  cutlery: 'M12 4v10c0 3 2 5 4 5v25 M8 4v9 M16 4v9 M34 4c4 4 5 12 4 18h-4v22',
  bowl: 'M6 24h36c0 10-8 16-18 16S6 34 6 24z M17 18c-2-3 2-5 0-8 M24 18c-2-3 2-5 0-8 M31 18c-2-3 2-5 0-8',
  chili: 'M10 38c12 2 24-8 26-22 M36 16c2-4 5-5 7-4 M10 38c-4 0-5-4-2-5 9-3 18-9 22-18',
  pot: 'M8 18h32v16c0 4-3 6-6 6H14c-3 0-6-2-6-6z M3 18h42 M17 12h14 M24 8v4',
  spoon: 'M24 44V24 M24 24c-5 0-7-6-7-11s3-9 7-9 7 4 7 9-2 11-7 11z',
  leaf: 'M10 38C10 20 22 10 38 10c0 16-10 28-28 28z M10 38 26 22',
  pan: 'M6 22h26v6c0 6-5 10-13 10S6 34 6 28z M32 25h12',
};

/** Where each drawing sits (percent of the page), its size (px) and turn (deg). */
const PLACES: readonly [keyof typeof DOODLES, number, number, number, number][] = [
  ['hat', 6, 10, 76, -12],
  ['whisk', 88, 8, 64, 18],
  ['bowl', 4, 70, 84, 6],
  ['chili', 92, 62, 60, -24],
  ['cutlery', 46, 4, 52, 8],
  ['pot', 78, 86, 72, -6],
  ['spoon', 24, 90, 56, 28],
  ['leaf', 60, 92, 48, -18],
  ['pan', 47, 72, 64, 14],
];

export function KitchenDoodles() {
  return (
    <div className="doodles" aria-hidden="true">
      {PLACES.map(([name, left, top, size, turn], i) => (
        <svg
          key={name}
          className={i % 3 === 0 ? 'doodle doodle--warm' : 'doodle'}
          viewBox="0 0 48 48"
          width={size}
          height={size}
          style={{ left: `${left}%`, top: `${top}%`, transform: `rotate(${turn}deg)` }}
        >
          <path d={DOODLES[name]} />
        </svg>
      ))}
    </div>
  );
}
