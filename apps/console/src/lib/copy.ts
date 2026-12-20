/**
 * Copies text for the copy buttons. The Clipboard API needs a secure page and permission;
 * where it is missing or refused (an http address on the local network, an older browser,
 * a locked-down WebView), a hidden text area and `execCommand('copy')` are tried instead.
 * Resolves to true only when one of them reports success.
 */
export type CopyDeps = {
  clipboard?: { writeText(text: string): Promise<void> } | undefined;
  fallback: (text: string) => boolean;
};

export async function copyText(text: string, deps: CopyDeps = browserDeps()): Promise<boolean> {
  if (deps.clipboard) {
    try {
      await deps.clipboard.writeText(text);
      return true;
    } catch {
      // Refused or not allowed here: try the older way below.
    }
  }
  try {
    return deps.fallback(text);
  } catch {
    return false;
  }
}

function browserDeps(): CopyDeps {
  return {
    clipboard: typeof navigator !== 'undefined' ? navigator.clipboard : undefined,
    fallback: textAreaCopy,
  };
}

function textAreaCopy(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.left = '0';
  area.style.opacity = '0';
  document.body.append(area);
  const active = document.activeElement as HTMLElement | null;
  area.select();
  area.setSelectionRange(0, text.length);
  // Deprecated but still the only way without the Clipboard API.
  const ok = document.execCommand('copy');
  area.remove();
  active?.focus();
  return ok;
}
