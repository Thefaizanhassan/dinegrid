import type { GuestDesign } from '@dinegrid/shared';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DEVICES, PREVIEW_MESSAGE, previewUrl, type Device } from '../lib/designs';

/**
 * The restaurant's real guest page in preview mode, drawn at a device's true width and
 * scaled to fit (D-208). Design changes are posted to the page, so it updates in place
 * without reloading; the address carries the design for the first paint.
 */
export function DevicePreview({
  token,
  design,
  device,
  title,
  basket = true,
  maxHeight,
  fitHeight,
  interactive = true,
}: {
  token: string;
  design: GuestDesign;
  device: Device;
  title: string;
  basket?: boolean;
  /** Cap on the scaled height in px (thumbnails crop the page). */
  maxHeight?: number;
  /** Scale the whole device down to fit this height in px (dialogs show the whole screen). */
  fitHeight?: number;
  /** False for thumbnails: not focusable or clickable. */
  interactive?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [width, setWidth] = useState(0);
  const size = DEVICES[device];
  // The address is fixed per device; later designs arrive as messages.
  const [src, setSrc] = useState(() =>
    previewUrl(token, design, { basket, compact: !interactive }),
  );
  const latest = useRef(design);
  latest.current = design;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setSrc(previewUrl(token, latest.current, { basket, compact: !interactive }));
  }, [token, basket, interactive]);

  // Send every change, and the latest design whenever the page says it is ready.
  useEffect(() => {
    frame.current?.contentWindow?.postMessage(
      { type: PREVIEW_MESSAGE, design },
      window.location.origin,
    );
  }, [design]);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== frame.current?.contentWindow) return;
      if ((event.data as { type?: unknown } | null)?.type === `${PREVIEW_MESSAGE}:ready`) {
        frame.current?.contentWindow?.postMessage(
          { type: PREVIEW_MESSAGE, design: latest.current },
          window.location.origin,
        );
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const scale =
    width > 0 ? Math.min(1, width / size.width, fitHeight ? fitHeight / size.height : Infinity) : 0;
  const height = Math.min(size.height * scale, maxHeight ?? Infinity);

  // The outer box takes the space it is given; the device inside is exactly the scaled
  // screen, so its frame never shows an empty strip beside or under the page.
  return (
    <div ref={box} className="device-fit">
      <div
        className={`device device--${device}${interactive ? '' : ' device--still'}`}
        style={scale > 0 ? { width: size.width * scale, height } : undefined}
      >
        {scale > 0 ? (
          <iframe
            ref={frame}
            src={src}
            title={title}
            loading="lazy"
            tabIndex={interactive ? undefined : -1}
            aria-hidden={interactive ? undefined : true}
            width={size.width}
            height={size.height}
            style={{ transform: `scale(${scale})` }}
          />
        ) : null}
      </div>
    </div>
  );
}
