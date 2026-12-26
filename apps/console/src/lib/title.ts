import { useEffect } from 'react';

const APP = 'DineGrid';

/** Names the browser tab after the page, so several open tabs can be told apart. */
export function pageTitle(title: string): string {
  return title ? `${title} · ${APP}` : APP;
}

export function useTitle(title: string, whole = pageTitle(title)): void {
  useEffect(() => {
    document.title = whole;
  }, [whole]);
}

/** The page's own description for search engines and shared links, while it is open. */
export function useDescription(text: string): void {
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!meta) return;
    const before = meta.content;
    meta.content = text;
    return () => {
      meta.content = before;
    };
  }, [text]);
}
