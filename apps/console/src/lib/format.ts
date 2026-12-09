const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});
const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' });

/** Integer paise → "₹999.00". Display only; amounts are never computed from this. */
export function formatInr(minor: number): string {
  return inr.format(minor / 100);
}

export function formatDateTime(ms: number | null | undefined): string {
  return ms == null ? '—' : dateTime.format(new Date(ms));
}

export function formatDate(ms: number | null | undefined): string {
  return ms == null ? '—' : date.format(new Date(ms));
}

/** "<input type=date>" value ↔ epoch ms (end of that day, India time). */
export function dateInputToEndOfDayIst(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return Date.parse(`${value}T23:59:59+05:30`);
}

/** Integer paise → "999.00" for an input box. */
export function minorToInput(minor: number): string {
  return `${Math.trunc(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}

/**
 * "999", "999.5" or "999.50" → 99950 paise, parsed as text so no floating-point rounding
 * touches money. Returns null for anything else.
 */
export function inputToMinor(value: string): number | null {
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const rupees = Number(match[1]);
  const paise = Number((match[2] ?? '').padEnd(2, '0'));
  return rupees * 100 + paise;
}

/** epoch ms → "<input type=date>" value in India time. */
export function msToDateInput(ms: number | null | undefined): string {
  if (ms == null) return '';
  return new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
