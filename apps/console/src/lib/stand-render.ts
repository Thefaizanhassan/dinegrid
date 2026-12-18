import { mix, readableOn, type QrDesign, type StandKind } from '@dinegrid/shared';
import { drawContained, drawQr } from './qr-render';

/**
 * Table stands with the table's QR code, drawn for print at 300 dots per inch (D-208).
 * The code always sits on its own light panel with the full quiet zone, so the stand's
 * colours can never make it harder to scan.
 */

export const STAND_SIZES: Record<StandKind, { width: number; height: number; inches: string }> = {
  tent: { width: 1200, height: 1800, inches: '4 × 6 in' },
  standee: { width: 1200, height: 2100, inches: '4 × 7 in' },
  sticker: { width: 1200, height: 1200, inches: '4 × 4 in' },
};

export type StandInfo = {
  url: string;
  tableCode: string;
  restaurant: string;
};

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Breaks `text` into lines no wider than `max` px. */
function lines(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > max && line) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

export function drawStand(
  canvas: HTMLCanvasElement,
  info: StandInfo,
  design: QrDesign,
  logo: HTMLImageElement | null,
) {
  const { stand, qr } = design;
  const { width: W, height: H } = STAND_SIZES[stand.kind];
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const pad = 90;
  const compact = stand.kind === 'sticker';

  ctx.fillStyle = stand.background;
  ctx.fillRect(0, 0, W, H);
  // A band of the accent colour along the top edge.
  ctx.fillStyle = stand.accent;
  ctx.fillRect(0, 0, W, compact ? 24 : 36);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  let y = compact ? 90 : 150;

  if (!compact && stand.showLogo && logo) {
    const side = 150;
    drawContained(ctx, logo, (W - side) / 2, y - 40, side);
    y += side;
  }
  if (stand.showName && info.restaurant) {
    ctx.fillStyle = mix(stand.ink, stand.background, 0.25);
    ctx.font = `600 ${compact ? 40 : 46}px ${FONT}`;
    ctx.fillText(info.restaurant.toUpperCase(), W / 2, y + (compact ? 10 : 40), W - pad * 2);
    y += compact ? 60 : 100;
  }
  if (stand.headline) {
    ctx.fillStyle = stand.ink;
    ctx.font = `800 ${compact ? 72 : 104}px ${FONT}`;
    for (const l of lines(ctx, stand.headline, W - pad * 2).slice(0, 2)) {
      y += compact ? 74 : 108;
      ctx.fillText(l, W / 2, y);
    }
  }
  if (stand.subline && !compact) {
    ctx.fillStyle = mix(stand.ink, stand.background, 0.3);
    ctx.font = `400 44px ${FONT}`;
    y += 30;
    for (const l of lines(ctx, stand.subline, W - pad * 2).slice(0, 3)) {
      y += 58;
      ctx.fillText(l, W / 2, y);
    }
  }

  // The code on its own panel, as large as the space allows.
  const footer = compact ? 150 : 330;
  const room = Math.min(W - pad * 2, H - y - footer - (compact ? 40 : 80));
  const panel = Math.max(360, room);
  const px = (W - panel) / 2;
  const py = y + (compact ? 30 : 60);
  ctx.fillStyle = qr.background;
  ctx.beginPath();
  ctx.roundRect(px - 16, py - 16, panel + 32, panel + 32, 36);
  ctx.fill();
  drawQr(ctx, info.url, px, py, panel, qr, qr.showLogo ? logo : null);

  // Table number pill.
  const label = `Table ${info.tableCode}`;
  ctx.font = `800 ${compact ? 60 : 72}px ${FONT}`;
  const tw = ctx.measureText(label).width + 90;
  const th = compact ? 92 : 110;
  const ty = py + panel + (compact ? 40 : 70);
  ctx.fillStyle = stand.accent;
  ctx.beginPath();
  ctx.roundRect((W - tw) / 2, ty, tw, th, th / 2);
  ctx.fill();
  ctx.fillStyle = readableOn(stand.accent);
  ctx.textBaseline = 'middle';
  ctx.fillText(label, W / 2, ty + th / 2 + 4);

  if (!compact) {
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = mix(stand.ink, stand.background, 0.4);
    ctx.font = `400 34px ${FONT}`;
    ctx.fillText('Point your phone camera at the code', W / 2, H - 70);
  }
}
