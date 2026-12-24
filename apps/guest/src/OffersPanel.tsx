import type { GuestOffersDto } from '@dinegrid/shared';
import { useEffect, useState } from 'react';
import { getJson } from './api';
import { formatInr } from './menu';

/**
 * The restaurant's coupons for guests, and how points work (D-238). Staff put a coupon on
 * the bill, so this only tells guests what to ask for. Nothing shows when there is none.
 */
export function OffersPanel() {
  const [offers, setOffers] = useState<GuestOffersDto | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    getJson<GuestOffersDto>('/guest/offers', controller.signal)
      .then(setOffers)
      .catch(() => {
        // Optional: the rest of the table's page works without it.
      });
    return () => controller.abort();
  }, []);

  if (!offers || (offers.coupons.length === 0 && !offers.loyalty)) return null;
  const { coupons, loyalty } = offers;
  return (
    <section className="seat offers" aria-labelledby="offers-title">
      <h2 id="offers-title">Offers</h2>
      {coupons.length > 0 ? (
        <>
          <p className="seat__hint">Tell staff the code before they prepare your bill.</p>
          <ul className="offers__list">
            {coupons.map((c) => (
              <li key={c.code}>
                <strong className="offers__code">{c.code}</strong>
                <span>
                  {c.description}
                  <span className="seat__hint offers__terms">{c.terms}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {loyalty ? (
        <p className="seat__hint">
          Earn {loyalty.pointsPer100} points for every ₹100 paid, each worth{' '}
          {formatInr(loyalty.pointValueMinor)} from {loyalty.minRedeemPoints} points. Verify your
          mobile number under Account, or give it to staff.
        </p>
      ) : null}
    </section>
  );
}
