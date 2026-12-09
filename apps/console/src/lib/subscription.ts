import type {
  EffectiveSubscriptionStatus,
  SubscriptionDto,
  SubscriptionUsageDto,
} from '@dinegrid/shared';

export type SubscriptionView = {
  subscription: SubscriptionDto | null;
  status: EffectiveSubscriptionStatus;
  usage: SubscriptionUsageDto;
};

export const SUBSCRIPTION_STATUS_TEXT: Record<EffectiveSubscriptionStatus, string> = {
  trialing: 'Free trial',
  active: 'Active',
  grace: 'Ended — grace period',
  expired: 'Expired',
  suspended: 'Suspended',
  none: 'No subscription',
};

export function limitText(used: number, max: number | null) {
  return max === null ? `${used} (unlimited)` : `${used} of ${max}`;
}
