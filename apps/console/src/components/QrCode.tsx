import { useMemo } from 'react';
import { QUIET_ZONE, qrMatrix, qrPath } from '../lib/qr';

/** A QR code as an SVG that scales to its box and prints sharply. */
export function QrCode({
  value,
  label,
  size = 160,
}: {
  value: string;
  label: string;
  size?: number;
}) {
  const { path, extent } = useMemo(() => {
    const matrix = qrMatrix(value);
    return { path: qrPath(matrix), extent: matrix.length + QUIET_ZONE * 2 };
  }, [value]);
  return (
    <svg
      className="qr"
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${extent} ${extent}`}
      shapeRendering="crispEdges"
    >
      <rect width={extent} height={extent} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
