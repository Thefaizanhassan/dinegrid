import {
  PLAN_CODES,
  PRICE_OVERRIDE_LABELS,
  type EffectiveSubscriptionStatus,
  type LimitDto,
  type PlanCode,
  type PlanPricesDto,
  type PlanRequestDto,
  type PriceLineDto,
  type PriceOverrideDto,
  type PriceOverrideKind,
  type SubscriptionDto,
  type SubscriptionUsageDto,
  type UpgradeOptionDto,
} from '@dinegrid/shared';
import { formatInr, inputToMinor } from './format';
import { discountText } from './plans';

export type SubscriptionView = {
  subscription: SubscriptionDto | null;
  status: EffectiveSubscriptionStatus;
  usage: SubscriptionUsageDto;
  /** The restaurant's own prices and limits (D-217). */
  pricing: PriceLineDto[];
  limits: LimitDto[];
  priceHistory: PriceOverrideDto[];
  requests: PlanRequestDto[];
  upgrades: UpgradeOptionDto[];
  /** What it pays on every plan; only in the Super Admin's view. */
  planPrices?: PlanPricesDto[];
};

/** "10% off", "₹499.00 off", "₹299.00 (custom)", "Standard price". */
export function describePriceChange(o: Pick<PriceOverrideDto, 'kind' | 'value'>): string {
  const v = o.value ?? 0;
  switch (o.kind) {
    case 'standard':
      return PRICE_OVERRIDE_LABELS.standard;
    case 'custom':
      return `${formatInr(v)} (custom price)`;
    case 'discount_percent':
      return `${v / 100}% off`;
    case 'discount_amount':
      return `${formatInr(v)} off`;
    case 'increase_percent':
      return `${v / 100}% more`;
    case 'increase_amount':
      return `${formatInr(v)} more`;
  }
}

export const isPercentKind = (kind: PriceOverrideKind) => kind.endsWith('_percent');

/** What the value field holds for a kind: rupees, a percentage, or nothing. */
export function priceValue(kind: PriceOverrideKind, text: string): number | null | undefined {
  if (kind === 'standard') return null;
  if (isPercentKind(kind)) {
    const n = Number(text);
    return text.trim() === '' || !Number.isFinite(n) ? undefined : Math.round(n * 100);
  }
  return inputToMinor(text) ?? undefined;
}

/** Why the restaurant pays something other than the plan's price; null when it does not. */
export function priceReason(line: Pick<PriceLineDto, 'current' | 'planDiscount'>): string | null {
  if (line.current) return describePriceChange(line.current);
  return line.planDiscount ? `${discountText(line.planDiscount)} (plan discount)` : null;
}

/** "3 left", "unlimited", "over by 2", or null when not counted. */
export function remainingText(l: Pick<LimitDto, 'value' | 'used' | 'remaining'>): string | null {
  if (l.value === null) return 'unlimited';
  if (l.used === null || l.remaining === null) return null;
  if (l.used > l.value)
    return `over by ${(l.used - l.value).toLocaleString('en-IN')}: nothing is removed, new ones wait`;
  return `${l.remaining.toLocaleString('en-IN')} left`;
}

export const SUBSCRIPTION_STATUS_TEXT: Record<EffectiveSubscriptionStatus, string> = {
  trialing: 'Free trial',
  active: 'Active',
  grace: 'Ended — grace period',
  expired: 'Expired',
  suspended: 'Suspended',
  none: 'No subscription',
};

/** The plans by the names they have now. */
export function planOptions(prices: PlanPricesDto[] | undefined): (readonly [PlanCode, string])[] {
  return PLAN_CODES.map(
    (c) =>
      [
        c,
        prices?.find((p) => p.planCode === c)?.planName ?? c.charAt(0).toUpperCase() + c.slice(1),
      ] as const,
  );
}
