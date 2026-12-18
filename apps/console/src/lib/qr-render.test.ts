import { describe, expect, it } from 'vitest';
import { LOGO_SHARE, alignmentCells, qrLayout, slugForFile } from './qr-render';
import { qrMatrix } from './qr';

const URL_ = 'https://dinegrid.example/t/lcfYEcJp1H3j-Nzmfw91HOtXjzW-o1T6';

describe('qrLayout', () => {
  it('keeps the three corner squares out of the data modules', () => {
    const l = qrLayout(URL_, false);
    expect(l.eyes).toEqual([
      [0, 0],
      [l.count - 7, 0],
      [0, l.count - 7],
    ]);
    const inEye = ([c, r]: [number, number]) =>
      l.eyes.some(([ec, er]) => c >= ec && c < ec + 7 && r >= er && r < er + 7);
    expect(l.modules.some(inEye)).toBe(false);
    expect(l.logo).toBeNull();
    // Every other dark module of the real code is drawn.
    const dark = qrMatrix(URL_)
      .flatMap((row, r) => row.map((d, c) => (d ? [c, r] : null)))
      .filter((x): x is number[] => x !== null);
    expect(l.modules.length).toBe(dark.length - l.eyes.length * 33);
  });

  it('with a logo, uses error correction H and clears a small centred square', () => {
    const plain = qrLayout(URL_, false);
    const l = qrLayout(URL_, true);
    expect(l.count).toBeGreaterThan(plain.count);
    expect(l.logo).not.toBeNull();
    const logo = l.logo ?? { start: 0, size: 0 };
    expect(logo.start * 2 + logo.size).toBe(l.count);
    expect(logo.size / l.count).toBeLessThanOrEqual(LOGO_SHARE + 2 / l.count);
    // Covered area stays far below what level H restores (~30%).
    expect((logo.size * logo.size) / (l.count * l.count)).toBeLessThan(0.08);
  });

  it('marks the alignment patterns, which the dots style keeps square', () => {
    expect(alignmentCells(21).size).toBe(0); // version 1 has none
    const v2 = alignmentCells(25);
    expect(v2.size).toBe(25); // one 5×5 pattern centred on (18, 18)
    expect(v2.has('16,16') && v2.has('20,20') && v2.has('18,18')).toBe(true);
    const v7 = alignmentCells(45);
    expect(v7.size).toBe(6 * 25); // 3×3 centres less the three under the eyes
    expect(v7.has('6,6')).toBe(false);
    // Every dark module of a real code's patterns is in its data modules.
    const layout = qrLayout('https://192.168.1.5:8787/t/BfeRWdIpdAQcXeu15lJQJg_MPipr6Ugy', false);
    const dark = new Set(layout.modules.map(([c, r]) => `${c},${r}`));
    const centre = [...layout.alignment].find((k) => dark.has(k));
    expect(layout.alignment.size).toBeGreaterThan(0);
    expect(centre).toBeDefined();
  });

  it('makes file-safe names', () => {
    expect(slugForFile('Masala House')).toBe('masala-house');
    expect(slugForFile('T-04 / Terrace')).toBe('t-04-terrace');
    expect(slugForFile('★')).toBe('qr');
  });
});
