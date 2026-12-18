import type { GuestOrderDto } from '@dinegrid/shared';
import { lazy, Suspense, useState } from 'react';
import { isActive } from '../tracking';

const GameSheet = lazy(() => import('./GameSheet'));

/**
 * The invitation under the order tracker while an order is on its way (D-218). Optional:
 * nothing opens unless the guest taps it, and the sheet stays open if the order is served
 * meanwhile, so a game is never cut off.
 */
export function GameCorner({ order }: { order: GuestOrderDto }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {isActive(order) ? (
        <section className="game-corner" aria-labelledby="game-corner-title">
          <span className="game-corner__art" aria-hidden="true">
            🎲🐍❓
          </span>
          <div>
            <h2 id="game-corner-title">Enjoy a game while you wait!</h2>
            <p>Eight quick games. Your order keeps updating while you play.</p>
          </div>
          <button type="button" className="button button--primary" onClick={() => setOpen(true)}>
            Play a game
          </button>
        </section>
      ) : null}
      {open ? (
        <Suspense fallback={null}>
          <GameSheet order={order} onClose={() => setOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
