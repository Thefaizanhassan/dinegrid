import { describe, expect, it } from 'vitest';
import { QUIET_ZONE, qrMatrix, qrPath } from './qr';

const URL_32 = 'https://order.example.com/t/AbCdEfGhIjKlMnOpQrStUvWxYz012345';

/** A finder pattern: 7×7 dark ring, light ring, 3×3 dark centre. */
function hasFinder(m: boolean[][], top: number, left: number) {
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      const ring = r === 0 || r === 6 || c === 0 || c === 6;
      const centre = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      if (m[top + r]![left + c] !== (ring || centre)) return false;
    }
  }
  return true;
}

describe('qrMatrix', () => {
  it('is square, of a valid QR size, with the three finder patterns', () => {
    const m = qrMatrix(URL_32);
    const n = m.length;
    expect(m.every((row) => row.length === n)).toBe(true);
    expect((n - 17) % 4).toBe(0); // version v has 17 + 4v modules
    expect(n).toBeGreaterThanOrEqual(21);
    expect(hasFinder(m, 0, 0)).toBe(true);
    expect(hasFinder(m, 0, n - 7)).toBe(true);
    expect(hasFinder(m, n - 7, 0)).toBe(true);
  });

  it('is deterministic and differs for different addresses', () => {
    expect(qrMatrix(URL_32)).toEqual(qrMatrix(URL_32));
    expect(qrMatrix(URL_32)).not.toEqual(qrMatrix(URL_32.replace('A', 'B')));
  });

  it('grows with the length of the text', () => {
    expect(qrMatrix('x'.repeat(200)).length).toBeGreaterThan(qrMatrix(URL_32).length);
  });
});

describe('qrPath', () => {
  it('draws one square per dark module, offset by the quiet zone', () => {
    const m = [
      [true, false],
      [false, true],
    ];
    expect(qrPath(m)).toBe(
      `M${QUIET_ZONE} ${QUIET_ZONE}h1v1h-1zM${QUIET_ZONE + 1} ${QUIET_ZONE + 1}h1v1h-1z`,
    );
  });
});
