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

const inrWhole = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

/** Integer paise → "₹2,499" when whole rupees, else "₹2,499.50". For price lists. */
export function formatInrShort(minor: number): string {
  return minor % 100 === 0 ? inrWhole.format(minor / 100) : inr.format(minor / 100);
}

/** "₹860", "₹12.4k", "₹3.2 lakh", "₹1.1 crore": for charts, where the exact amount is near. */
export function formatInrCompact(minor: number): string {
  const rupees = Math.round(minor / 100);
  const short = (n: number, unit: string) => `₹${Number(n.toFixed(1))}${unit}`;
  const size = Math.abs(rupees);
  if (size >= 9_995_000) return short(rupees / 10_000_000, ' crore');
  if (size >= 99_950) return short(rupees / 100_000, ' lakh');
  if (size >= 1000) return short(rupees / 1000, 'k');
  return `₹${rupees}`;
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

/** How long ago, roughly: "just now", "12 min", "2 h 5 min", "3 days". */
export function formatSince(ms: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - ms) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day' : `${days} days`;
}

/** An E.164 number for reading: Indian mobiles as "+91 98765 43210", others unchanged. */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return 'Not given';
  const india = /^\+91(\d{5})(\d{5})$/.exec(e164);
  return india ? `+91 ${india[1]} ${india[2]}` : e164;
}
