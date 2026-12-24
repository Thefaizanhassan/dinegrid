import {
  costInput,
  costLabel,
  formatQuantity,
  type InventoryUnit,
  type PurchaseOrderDto,
} from '@dinegrid/shared';

/** "₹400 per kg", as people price ingredients. */
export function costText(costPer1000Minor: number, unit: InventoryUnit): string {
  return `₹${costInput(costPer1000Minor, unit)} ${costLabel(unit)}`;
}

/** The order as a message to copy and send to the supplier. */
export function orderMessage(
  order: Pick<PurchaseOrderDto, 'number' | 'lines' | 'note'>,
  restaurant: string,
  outlet: string,
): string {
  return [
    `Purchase order #${order.number} from ${restaurant}, ${outlet}`,
    ...order.lines.map(
      (l) =>
        `- ${l.ingredient.name}: ${formatQuantity(l.quantity, l.ingredient.unit)}` +
        (l.costPer1000Minor > 0 ? ` at ${costText(l.costPer1000Minor, l.ingredient.unit)}` : ''),
    ),
    ...(order.note ? [order.note] : []),
  ].join('\n');
}
