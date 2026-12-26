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
