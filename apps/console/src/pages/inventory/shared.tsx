import { FOOD_COST_HIGH_BPS, formatFoodCost } from '@dinegrid/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { useSession } from '../../lib/session';

export type Message = { kind: 'error' | 'success'; text: string } | null;

/** Answers `null` when the restaurant's plan has no inventory, so the page can say so. */
export async function gated<T>(load: Promise<T>): Promise<T | null> {
  try {
    return await load;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'FEATURE_NOT_IN_PLAN') return null;
    throw e;
  }
}

/** One id per open form: sending the same form twice is recorded once by the server. */
export function useRequestId() {
  return useState(() => crypto.randomUUID())[0];
}

export function PlanGate({ what = 'Inventory is' }: { what?: string }) {
  const { can } = useSession();
  return (
    <section className="panel">
      <p className="empty">
        {what} part of the Professional and Enterprise plans. Your plan does not include it.{' '}
        {can('subscription.manage') ? (
          <Link to="/subscription">See plans on the Subscription page.</Link>
        ) : (
          'Ask the restaurant owner to move up a plan.'
        )}
      </p>
    </section>
  );
}

/** Food cost as a share of the price, marked at or above FOOD_COST_HIGH_BPS. */
export function FoodCost({ bps }: { bps: number | null }) {
  if (bps === null) return <span className="muted">—</span>;
  const high = bps >= FOOD_COST_HIGH_BPS;
  return (
    <span className={high ? 'food-cost food-cost--high' : 'food-cost'}>
      {formatFoodCost(bps)}
      {high ? <span className="visually-hidden"> (high)</span> : null}
    </span>
  );
}
