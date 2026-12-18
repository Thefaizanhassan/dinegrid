import { useCallback, useEffect, useState } from 'react';
import type { GameProps } from './catalogue';
import { canMove, DISHES, MERGE_SIZE, newGrid, slide, spawn, type Move } from './merge';
import { ARROWS, swipeHandlers, useBest } from './sound';
import { Scores, Status } from './ui';

/** Merge Kitchen: slide the board, two of the same dish cook into the next one. */
export default function Merge({ play }: GameProps) {
  const [grid, setGrid] = useState(() => newGrid(Math.random));
  const [score, setScore] = useState(0);
  const [best, offerBest] = useBest('merge');
  const over = !canMove(grid);
  const top = Math.max(...grid);

  const go = useCallback(
    (m: Move) => {
      setGrid((g) => {
        if (!canMove(g)) return g;
        const r = slide(g, m);
        if (!r.moved) return g;
        if (r.gained) {
          setScore((s) => s + r.gained);
          play('good');
        } else play('move');
        return spawn(r.grid, Math.random);
      });
    },
    [play],
  );
  useEffect(() => {
    if (over) {
      offerBest(score);
      play('bad');
    }
  }, [over, score, offerBest, play]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const d = ARROWS[e.key];
      if (!d) return;
      e.preventDefault();
      go(d);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  return (
    <div className="g-game">
      <Scores
        items={[
          ['Score', score],
          ['Best', Math.max(best, score)],
          ['Top dish', DISHES[top - 1] ?? '—'],
        ]}
      />
      <Status tone={over ? 'lose' : undefined}>
        {over
          ? `Kitchen full — you scored ${score}.`
          : 'Swipe or use the arrow keys: two of a kind cook into the next dish'}
      </Status>
      <div
        className="merge"
        style={{ gridTemplateColumns: `repeat(${MERGE_SIZE}, 1fr)` }}
        {...swipeHandlers(go)}
        role="grid"
        aria-label="Kitchen board"
      >
        {grid.map((v, i) => (
          <span
            key={i}
            className={`merge__tile${v ? ` merge__tile--${Math.min(v, 11)}` : ''}`}
            role="gridcell"
            aria-label={v ? `Level ${v}` : 'Empty'}
          >
            {v ? DISHES[v - 1] : ''}
          </span>
        ))}
      </div>
      <p className="g-legend" aria-label="Dishes from first to last">
        {DISHES.join(' → ')}
      </p>
      <button
        type="button"
        className="button button--primary g-wide"
        onClick={() => {
          setGrid(newGrid(Math.random));
          setScore(0);
        }}
      >
        {over ? 'Play again' : 'Restart'}
      </button>
    </div>
  );
}
