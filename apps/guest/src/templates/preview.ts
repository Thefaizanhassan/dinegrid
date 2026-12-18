import { normaliseDesign, type GuestDesign } from '@dinegrid/shared';
import { useEffect, useState } from 'react';

/**
 * Preview mode (D-208): `/t/<token>?preview` shows the menu in a design the console is
 * still editing. The design arrives in the address (`#design=<json>`) and, from the
 * console's studio on this same site, by `postMessage`. Nothing is saved, nobody joins the
 * table and no order can be placed; only the owner's own screen sees it.
 */
export const PREVIEW_MESSAGE = 'dinegrid:guest-design';

export function isPreview(search: string = window.location.search): boolean {
  return new URLSearchParams(search).has('preview');
}

/** The design in `#design=…`, or null. */
export function designFromHash(hash: string): GuestDesign | null {
  const match = /(?:^#|&)design=([^&]+)/.exec(hash);
  if (!match?.[1]) return null;
  try {
    return normaliseDesign(JSON.parse(decodeURIComponent(match[1])));
  } catch {
    return null;
  }
}

/** The design to preview, kept up to date from the console; null outside preview mode. */
export function usePreviewDesign(enabled: boolean): GuestDesign | null {
  const [design, setDesign] = useState<GuestDesign | null>(() =>
    enabled ? designFromHash(window.location.hash) : null,
  );
  useEffect(() => {
    if (!enabled) return undefined;
    const onMessage = (event: MessageEvent) => {
      // Only the console on this same site may change what the preview shows.
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: unknown; design?: unknown } | null;
      if (data?.type === PREVIEW_MESSAGE) setDesign(normaliseDesign(data.design));
    };
    window.addEventListener('message', onMessage);
    // Tell the console the preview is ready for the latest draft.
    window.parent?.postMessage({ type: `${PREVIEW_MESSAGE}:ready` }, window.location.origin);
    return () => window.removeEventListener('message', onMessage);
  }, [enabled]);
  return design;
}
