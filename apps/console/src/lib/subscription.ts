import {
  PRICE_OVERRIDE_LABELS,
  type EffectiveSubscriptionStatus,
  type LimitDto,
  type PlanRequestDto,
  type PriceLineDto,
  type PriceOverrideDto,
  type SubscriptionDto,
  type SubscriptionUsageDto,
  type UpgradeOptionDto,
} from '@dinegrid/shared';
import { formatInr } from './format';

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

/** "3 left", "unlimited", "over by 2", or null when not counted. */
export function remainingText(l: Pick<LimitDto, 'value' | 'used' | 'remaining'>): string | null {
  if (l.value === null) return 'unlimited';
  if (l.used === null || l.remaining === null) return null;
  if (l.used > l.value) return `over by ${l.used - l.value}: nothing is removed, new ones wait`;
  return `${l.remaining} left`;
}

export const SUBSCRIPTION_STATUS_TEXT: Record<EffectiveSubscriptionStatus, string> = {
  trialing: 'Free trial',
  active: 'Active',
  grace: 'Ended — grace period',
  expired: 'Expired',
  suspended: 'Suspended',
  none: 'No subscription',
};
