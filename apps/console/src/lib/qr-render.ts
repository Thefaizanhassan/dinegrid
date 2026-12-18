import { DEFAULT_QR_DESIGN, qrStyleIssues, type QrStyle } from '@dinegrid/shared';
import { QUIET_ZONE, qrMatrix } from './qr';

/**
 * Draws QR codes on a canvas for PNG downloads and the QR studio (D-208). The code keeps
 * the parts phones need: a 4-module quiet zone, the three corner "eyes" whole, and, with a
 * logo, the strongest error correction (H) with the logo kept to a small middle square.
 */

/** The share of the code's width a logo may cover (EC level H restores up to ~30%). */
export const LOGO_SHARE = 0.22;

export type QrLayout = {
  /** Modules across the code itself (without the quiet zone). */
  count: number;
  /** Dark data modules to draw as [col, row], with the eyes and the logo square left out. */
  modules: [number, number][];
  /** Top-left [col, row] of each 7×7 eye. */
  eyes: [number, number][];
  /** Dark modules of the 5×5 alignment patterns (also in `modules`): kept square in every style. */
  alignment: Set<string>;
  /** The cleared middle square for a logo, in modules, or null. */
  logo: { start: number; size: number } | null;
};

/** Centres of the alignment patterns by QR version (ISO/IEC 18004, table E.1), versions 2–20. */
const ALIGNMENT_CENTRES: Record<number, number[]> = {
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
  11: [6, 30, 54],
  12: [6, 32, 58],
  13: [6, 34, 62],
  14: [6, 26, 46, 66],
  15: [6, 26, 48, 70],
  16: [6, 26, 50, 74],
  17: [6, 30, 54, 78],
  18: [6, 30, 56, 82],
  19: [6, 30, 58, 86],
  20: [6, 34, 62, 90],
};

/** The modules of each alignment pattern, as "col,row" keys. */
export function alignmentCells(count: number): Set<string> {
  const centres = ALIGNMENT_CENTRES[(count - 17) / 4] ?? [];
  const last = centres[centres.length - 1];
  const cells = new Set<string>();
  for (const cr of centres)
    for (const cc of centres) {
      // The three corners taken by the eyes carry no alignment pattern.
      if ((cr === 6 && cc === 6) || (cr === 6 && cc === last) || (cr === last && cc === 6))
        continue;
      for (let r = cr - 2; r <= cr + 2; r++)
        for (let c = cc - 2; c <= cc + 2; c++) cells.add(`${c},${r}`);
    }
  return cells;
}

/** Where everything goes, in module units: pure, so it can be unit tested. */
export function qrLayout(text: string, withLogo: boolean): QrLayout {
  const matrix = qrMatrix(text, withLogo ? 'H' : 'M');
  const n = matrix.length;
  const eyes: [number, number][] = [
    [0, 0],
    [n - 7, 0],
    [0, n - 7],
  ];
  const inEye = (c: number, r: number) =>
    eyes.some(([ec, er]) => c >= ec && c < ec + 7 && r >= er && r < er + 7);
  let logo: QrLayout['logo'] = null;
  if (withLogo) {
    // Odd or even to match n, so the square sits exactly in the middle.
    let size = Math.round(n * LOGO_SHARE);
    if ((n - size) % 2 !== 0) size += 1;
    logo = { start: (n - size) / 2, size };
  }
  const inLogo = (c: number, r: number) =>
    !!logo &&
    c >= logo.start &&
    c < logo.start + logo.size &&
    r >= logo.start &&
    r < logo.start + logo.size;
  const modules: [number, number][] = [];
  matrix.forEach((cells, r) =>
    cells.forEach((dark, c) => {
      if (dark && !inEye(c, r) && !inLogo(c, r)) modules.push([c, r]);
    }),
  );
  return { count: n, modules, eyes, alignment: alignmentCells(n), logo };
}

type Ctx = CanvasRenderingContext2D;

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function drawEye(ctx: Ctx, x: number, y: number, m: number, style: QrStyle) {
  ctx.fillStyle = style.eyeColour;
  if (style.eyes === 'circle') {
    ctx.beginPath();
    ctx.arc(x + 3.5 * m, y + 3.5 * m, 3.5 * m, 0, Math.PI * 2);
    ctx.arc(x + 3.5 * m, y + 3.5 * m, 2.5 * m, 0, Math.PI * 2, true);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + 3.5 * m, y + 3.5 * m, 1.5 * m, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const r = style.eyes === 'rounded' ? 1.6 * m : 0;
  ctx.beginPath();
  ctx.roundRect(x, y, 7 * m, 7 * m, r);
  ctx.roundRect(x + m, y + m, 5 * m, 5 * m, Math.max(0, r - m * 0.6));
  ctx.fill('evenodd');
  roundRect(ctx, x + 2 * m, y + 2 * m, 3 * m, 3 * m, r ? m * 0.8 : 0);
}

/**
 * Draws the code for `text` with its quiet zone into the square at (x, y) of side `size`.
 * Module size is whole pixels where the square allows, so edges stay crisp.
 */
export function drawQr(
  ctx: Ctx,
  text: string,
  x: number,
  y: number,
  size: number,
  style: QrStyle,
  logo: CanvasImageSource | null = null,
) {
  const layout = qrLayout(text, style.showLogo && !!logo);
  const extent = layout.count + QUIET_ZONE * 2;
  const m = size >= extent * 2 ? Math.floor(size / extent) : size / extent;
  const offset = (size - m * extent) / 2;
  const ox = x + offset + QUIET_ZONE * m;
  const oy = y + offset + QUIET_ZONE * m;

  ctx.fillStyle = style.background;
  ctx.fillRect(x, y, size, size);

  ctx.fillStyle = style.foreground;
  if (style.modules === 'square') {
    // One path, slightly overlapping, so no hairlines show between modules.
    ctx.beginPath();
    for (const [c, r] of layout.modules) ctx.rect(ox + c * m, oy + r * m, m + 0.5, m + 0.5);
    ctx.fill();
  } else if (style.modules === 'dots') {
    // Scanners find the alignment patterns by their solid outline: those stay square.
    ctx.beginPath();
    for (const [c, r] of layout.modules) {
      if (layout.alignment.has(`${c},${r}`)) {
        ctx.rect(ox + c * m, oy + r * m, m + 0.5, m + 0.5);
        continue;
      }
      ctx.moveTo(ox + (c + 0.5) * m + m * 0.46, oy + (r + 0.5) * m);
      ctx.arc(ox + (c + 0.5) * m, oy + (r + 0.5) * m, m * 0.46, 0, Math.PI * 2);
    }
    ctx.fill();
  } else {
    ctx.beginPath();
    for (const [c, r] of layout.modules) ctx.roundRect(ox + c * m, oy + r * m, m, m, m * 0.32);
    ctx.fill();
  }

  for (const [c, r] of layout.eyes) drawEye(ctx, ox + c * m, oy + r * m, m, style);

  if (layout.logo && logo) {
    const pad = m * 0.5;
    const lx = ox + layout.logo.start * m;
    const side = layout.logo.size * m;
    ctx.fillStyle = style.background;
    roundRect(ctx, lx, oy + layout.logo.start * m, side, side, m);
    drawContained(ctx, logo, lx + pad, oy + layout.logo.start * m + pad, side - pad * 2);
  }
}

/** Draws an image inside a square, keeping its proportions. */
export function drawContained(
  ctx: Ctx,
  img: CanvasImageSource,
  x: number,
  y: number,
  side: number,
) {
  const w = 'naturalWidth' in img ? img.naturalWidth : (img as HTMLCanvasElement).width;
  const h = 'naturalHeight' in img ? img.naturalHeight : (img as HTMLCanvasElement).height;
  if (!w || !h) return;
  const scale = Math.min(side / Number(w), side / Number(h));
  const dw = Number(w) * scale;
  const dh = Number(h) * scale;
  ctx.drawImage(img, x + (side - dw) / 2, y + (side - dh) / 2, dw, dh);
}

/** Loads an image from this site (so the canvas can still be saved as PNG). */
export function loadImage(url: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export type TableCardInfo = { url: string; tableCode: string; restaurant: string; outlet?: string };

/** The plain downloadable PNG of one table's code: the code, then the table and restaurant. */
export function drawTableCard(
  canvas: HTMLCanvasElement,
  info: TableCardInfo,
  style: QrStyle = DEFAULT_QR_DESIGN.qr,
  logo: HTMLImageElement | null = null,
) {
  const W = 1024;
  const H = 1224;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = style.background;
  ctx.fillRect(0, 0, W, H);
  drawQr(ctx, info.url, 32, 32, W - 64, style, logo);
  ctx.fillStyle = style.foreground;
  ctx.textAlign = 'center';
  ctx.font = '700 64px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.fillText(`Table ${info.tableCode}`, W / 2, H - 112);
  ctx.font = '400 34px system-ui, -apple-system, "Segoe UI", sans-serif';
  const sub = info.outlet ? `${info.restaurant} · ${info.outlet}` : info.restaurant;
  ctx.fillText(sub, W / 2, H - 56, W - 96);
}

/** File-name-safe text: "Masala House" → "masala-house". */
export function slugForFile(text: string) {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'qr'
  );
}

/** Saves the canvas as a PNG file. */
export function downloadCanvas(canvas: HTMLCanvasElement, fileName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Could not make the image'));
        return;
      }
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = fileName;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
      resolve();
    }, 'image/png');
  });
}

/** Downloads one table's code as a PNG; refuses a style phones could not read. */
export async function downloadTablePng(
  info: TableCardInfo,
  style: QrStyle = DEFAULT_QR_DESIGN.qr,
  logoUrl: string | null = null,
) {
  if (qrStyleIssues(style).length > 0) throw new Error('This QR style is not readable enough');
  const canvas = document.createElement('canvas');
  const logo = style.showLogo ? await loadImage(logoUrl) : null;
  drawTableCard(canvas, info, style, logo);
  await downloadCanvas(
    canvas,
    `${slugForFile(info.restaurant)}-table-${slugForFile(info.tableCode)}.png`,
  );
}
