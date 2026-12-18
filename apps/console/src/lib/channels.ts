import {
  FULFILMENT_LABELS,
  ORDER_SOURCE_LABELS,
  type Fulfilment,
  type OrderDto,
  type OrderSource,
} from '@dinegrid/shared';

/**
 * How an order is named on staff screens (D-215): "Table T4" for a table's order, the
 * platform and its own order id for a Zomato or Swiggy order.
 */
export function orderPlace(o: Pick<OrderDto, 'table' | 'platform'>): string {
  if (o.platform) return `${o.platform.name} ${o.platform.externalOrderId}`;
  return o.table ? `Table ${o.table.code}` : 'No table';
}

/** The badge for an order's source: platforms always, table orders never (they are the usual). */
export function sourceBadge(
  source: OrderSource,
  platformName?: string | null,
): { text: string; className: string } | null {
  if (source === 'dinegrid' || source === 'staff') return null;
  return {
    text: platformName || ORDER_SOURCE_LABELS[source],
    className: `badge badge--source badge--source-${source}`,
  };
}

/** The fulfilment badge, shown for anything but dine-in. */
export function fulfilmentBadge(f: Fulfilment): string | null {
  return f === 'dine_in' ? null : FULFILMENT_LABELS[f];
}

/** Paise from what staff type ("249", "249.50"); null when it is not an amount. */
export function paiseFrom(text: string): number | null {
  const t = text.trim();
  if (t === '') return 0;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
  const [rupees = '0', paise = ''] = t.split('.');
  return Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
}
