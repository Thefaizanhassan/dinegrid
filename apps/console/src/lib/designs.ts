import type { BranchDto, GuestDesign, TableDto } from '@dinegrid/shared';
import { api } from './api';

/** The guest app's preview message (must match apps/guest/src/templates/preview.ts). */
export const PREVIEW_MESSAGE = 'dinegrid:guest-design';

export const DEVICES = {
  phone: { label: 'Phone', width: 390, height: 844 },
  tablet: { label: 'Tablet', width: 834, height: 1112 },
  desktop: { label: 'Desktop', width: 1280, height: 800 },
} as const;
export type Device = keyof typeof DEVICES;

/**
 * The guest page of a real table in preview mode: the restaurant's own menu in `design`,
 * with nothing saved or ordered (D-208). `basket` shows two dishes in the basket bar.
 */
export function previewUrl(
  token: string,
  design: GuestDesign,
  options: { basket?: boolean; compact?: boolean } = {},
): string {
  const flags = `${options.basket ? '&basket' : ''}${options.compact ? '&compact' : ''}`;
  return `/t/${encodeURIComponent(token)}?preview${flags}#design=${encodeURIComponent(JSON.stringify(design))}`;
}

export type PreviewTables = {
  /** A QR token to preview with; null when the restaurant has no active table yet. */
  token: string | null;
  /** Active tables with a QR code, across every outlet. */
  count: number;
  /** A real guest address for "Open guest menu". */
  url: string | null;
};

/** Finds a table to preview on and counts the tables guests can scan. */
export async function loadPreviewTables(signal?: AbortSignal): Promise<PreviewTables> {
  const { branches } = await api.get<{ branches: BranchDto[] }>('/tenant/branches', signal);
  const lists = await Promise.all(
    branches
      .filter((b) => b.status === 'active')
      .map((b) =>
        api
          .get<{ tables: TableDto[] }>(`/tenant/branches/${b.id}/tables`, signal)
          .then((r) => r.tables),
      ),
  );
  const tables = lists.flat().filter((t) => t.status === 'active' && t.qr);
  const first = tables[0];
  return { token: first?.qr?.token ?? null, count: tables.length, url: first?.qr?.url ?? null };
}
