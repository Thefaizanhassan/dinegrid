import { useState } from 'react';
import { PlateIcon } from '../icons';

/**
 * A dish's photo in any template (D-214). A missing photo (when `placeholder` is set) or one
 * that fails to load shows a calm plate mark in the template's colours instead of a broken
 * image, at the same size so rows never jump. Lazy, async-decoded and sized up front.
 */
export function DishPhoto({
  src,
  className,
  size,
  placeholder = false,
}: {
  src: string | null;
  className: string;
  /** The square size in CSS pixels the layout reserves. */
  size: number;
  /** Show the plate mark when the dish has no photo at all (photo-led layouts). */
  placeholder?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (src && failed !== src) {
    return (
      <img
        className={className}
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(src)}
      />
    );
  }
  if (!src && !placeholder) return null;
  return (
    <span className={`${className} dish-photo--empty`} aria-hidden="true">
      <PlateIcon />
    </span>
  );
}
