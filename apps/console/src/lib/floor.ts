import type { FloorTableDto, OrderStageCounts } from '@dinegrid/shared';
import { formatSince } from './format';

/** "1 waiting · 2 in the kitchen · 1 ready", leaving out what is zero; served is not shown. */
export function ordersText(orders: OrderStageCounts): string {
  const parts: string[] = [];
  if (orders.waiting > 0) parts.push(`${orders.waiting} waiting`);
  if (orders.in_kitchen > 0) parts.push(`${orders.in_kitchen} in the kitchen`);
  if (orders.ready > 0) parts.push(`${orders.ready} ready`);
  return parts.join(' · ');
}

/** The line under a table's status: who is there and for how long, or when it is free again. */
export function tableDetail(t: FloorTableDto, now: number): string {
  if (t.sitting) {
    const n = t.sitting.guests;
    return `${n} ${n === 1 ? 'guest' : 'guests'} · ${formatSince(t.sitting.openedAt, now)}`;
  }
  if (t.freeAt !== null) {
    const minutes = Math.max(1, Math.ceil((t.freeAt - now) / 60_000));
    return `Free again in ${minutes} min`;
  }
  return `${t.table.seats} ${t.table.seats === 1 ? 'seat' : 'seats'}`;
}

/**
 * How long to wait before reading the floor again because a status changes with time (a
 * closed table turning free): a moment after `nextChangeAt`, or null when nothing will.
 */
export function refreshDelay(nextChangeAt: number | null, now: number): number | null {
  if (nextChangeAt === null) return null;
  return Math.max(1_000, nextChangeAt - now + 500);
}
