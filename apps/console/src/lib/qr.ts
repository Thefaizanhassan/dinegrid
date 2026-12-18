import qrcode from 'qrcode-generator';

/** Light modules around the code, as the QR standard asks for reliable scanning. */
export const QUIET_ZONE = 4;

/**
 * The QR matrix for `text` (error correction M: still scans with ~15% of the sticker worn
 * or dirty). Version chosen automatically from the length. `H` (~30%) is used when a logo
 * covers the middle.
 */
export function qrMatrix(text: string, level: 'M' | 'H' = 'M'): boolean[][] {
  const qr = qrcode(0, level);
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, row) =>
    Array.from({ length: n }, (_, col) => qr.isDark(row, col)),
  );
}

/**
 * An SVG path drawing every dark module as a 1×1 square, offset by the quiet zone. One
 * path keeps the DOM small; React renders it, so no markup string is ever injected.
 */
export function qrPath(matrix: boolean[][]): string {
  const parts: string[] = [];
  matrix.forEach((cells, row) => {
    cells.forEach((dark, col) => {
      if (dark) parts.push(`M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`);
    });
  });
  return parts.join('');
}
