import type { AssistanceRequestDto, OrderDto, WaiterTableDto } from '@dinegrid/shared';

/** Lines of the table's orders waiting at the pass: what "Served" takes to the table. */
export function readyLines(orders: readonly OrderDto[]): string[] {
  return orders.flatMap((o) =>
    o.status === 'confirmed'
      ? o.lines.filter((l) => l.kitchenStatus === 'ready').map((l) => l.id)
      : [],
  );
}

/** Calls that were not there the last time the screen looked (none on its first look). */
export function newCalls(
  previous: readonly string[] | null,
  current: readonly AssistanceRequestDto[],
): AssistanceRequestDto[] {
  if (previous === null) return [];
  const seen = new Set(previous);
  return current.filter((r) => !seen.has(r.id));
}

/** "Table T1 calls a waiter" / "Table T1 asks for the bill". */
export function callText(request: Pick<AssistanceRequestDto, 'kind' | 'table'>): string {
  return `Table ${request.table.code} ${request.kind === 'bill' ? 'asks for the bill' : 'calls a waiter'}`;
}

/** The calls of one table, for its card. */
export function callsAt(
  requests: readonly AssistanceRequestDto[],
  tableId: string,
): AssistanceRequestDto[] {
  return requests.filter((r) => r.table.id === tableId);
}

/** A short line about what is happening at the table, for the top of its card. */
export function tableSummary(table: WaiterTableDto): string {
  if (!table.sitting) return 'No guests';
  const guests = table.sitting.guests.length;
  const who = `${guests} ${guests === 1 ? 'guest' : 'guests'}`;
  const orders = table.orders.filter((o) => o.status !== 'rejected').length;
  if (orders === 0) return `${who} · no orders yet`;
  return `${who} · ${orders} ${orders === 1 ? 'order' : 'orders'}`;
}
