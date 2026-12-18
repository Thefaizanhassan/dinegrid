import type { GuestOrderDto } from '@dinegrid/shared';
import { Suspense, useEffect, useRef, useState } from 'react';
import { trackOrder } from '../tracking';
import { GAMES } from './catalogue';
import './games.css';
import { usePageVisible, useSound } from './sound';

/**
 * The games corner (D-218): a full-screen sheet over the orders tab. The order stays live
 * underneath it (the strip at the top shows where it stands), nothing here calls the API, and
 * each game is downloaded only when it is opened. Clocks and animations stop while the tab
 * is hidden.
 */
export default function GameSheet({
  order,
  onClose,
}: {
  order: GuestOrderDto;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [gameId, setGameId] = useState<string | null>(null);
  const { muted, toggle, play } = useSound();
  const visible = usePageVisible();
  const game = GAMES.find((g) => g.id === gameId);
  const t = trackOrder(order);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className="games"
      aria-labelledby="games-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className="games__bar">
        <button type="button" className="button button--small" onClick={onClose}>
          ← Back to your order
        </button>
        <button
          type="button"
          className="button button--small button--quiet"
          aria-pressed={muted}
          onClick={toggle}
        >
          {muted ? '🔇 Sound off' : '🔊 Sound on'}
        </button>
      </header>
      <p className={`games__order games__order--${t.outcome}`} role="status" aria-live="polite">
        Order #{order.number}: <strong>{t.title}</strong>
      </p>
      <div className="games__body">
        {game ? (
          <>
            <div className="games__head">
              <button
                type="button"
                className="button button--small button--quiet"
                onClick={() => setGameId(null)}
              >
                ← All games
              </button>
              <h2 id="games-title">
                <span aria-hidden="true">{game.icon}</span> {game.name}
              </h2>
            </div>
            <Suspense fallback={<p role="status">Loading {game.name}…</p>}>
              <game.load play={play} active={visible} />
            </Suspense>
          </>
        ) : (
          <>
            <h2 id="games-title">Pick a game</h2>
            <p className="games__note">Just for fun while you wait — your order keeps updating.</p>
            <ul className="games__list">
              {GAMES.map((g) => (
                <li key={g.id}>
                  <button type="button" className="games__pick" onClick={() => setGameId(g.id)}>
                    <span className="games__icon" aria-hidden="true">
                      {g.icon}
                    </span>
                    <span>
                      <strong>{g.name}</strong>
                      <small>{g.blurb}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </dialog>
  );
}
