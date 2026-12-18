import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameProps } from './catalogue';
import { newSnake, SNAKE_SIZE, step, turn, type Dir } from './snake';
import { ARROWS, swipeHandlers, useBest, useInterval } from './sound';
import { Scores, Status } from './ui';

export default function Snake({ play, active }: GameProps) {
  const [state, setState] = useState(() => newSnake(Math.random));
  const [running, setRunning] = useState(false);
  const [best, offerBest] = useBest('snake');
  const wanted = useRef<Dir>(state.dir);

  const steer = useCallback((d: Dir) => {
    wanted.current = d;
    setRunning(true);
  }, []);
  const tick = useCallback(() => {
    setState((s) => {
      const next = step(s, turn(s.dir, wanted.current), Math.random);
      if (next.score > s.score) play('good');
      if (next.over) play('bad');
      return next;
    });
  }, [play]);
  const speed = Math.max(90, 200 - state.score * 6);
  useInterval(tick, speed, active && running && !state.over);

  useEffect(() => {
    if (state.over) offerBest(state.score);
  }, [state.over, state.score, offerBest]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const d = ARROWS[e.key];
      if (!d) return;
      e.preventDefault();
      steer(d);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [steer]);

  const restart = () => {
    const s = newSnake(Math.random);
    wanted.current = s.dir;
    setState(s);
    setRunning(false);
  };
  const head = state.body[0];
  const pct = 100 / SNAKE_SIZE;

  return (
    <div className="g-game">
      <Scores
        items={[
          ['Score', state.score],
          ['Best', Math.max(best, state.score)],
        ]}
      />
      <Status tone={state.over ? 'lose' : undefined}>
        {state.over
          ? `Game over — you scored ${state.score}.`
          : !running
            ? 'Swipe, use the arrows or the buttons to start'
            : !active
              ? 'Paused'
              : 'Eat the food, avoid the walls and your tail'}
      </Status>
      <div
        className="snake"
        role="img"
        aria-label={`Snake board, score ${state.score}`}
        {...swipeHandlers(steer)}
      >
        <span
          className="snake__food"
          style={{
            left: `${state.food.x * pct}%`,
            top: `${state.food.y * pct}%`,
            width: `${pct}%`,
            height: `${pct}%`,
          }}
        >
          🍎
        </span>
        {state.body.map((p, i) => (
          <span
            key={i}
            className={`snake__seg${p === head ? ' snake__seg--head' : ''}`}
            style={{
              left: `${p.x * pct}%`,
              top: `${p.y * pct}%`,
              width: `${pct}%`,
              height: `${pct}%`,
            }}
          />
        ))}
      </div>
      <div className="g-pad" aria-label="Direction buttons">
        <button type="button" className="g-pad__up" aria-label="Up" onClick={() => steer('up')}>
          ▲
        </button>
        <button
          type="button"
          className="g-pad__left"
          aria-label="Left"
          onClick={() => steer('left')}
        >
          ◀
        </button>
        <button
          type="button"
          className="g-pad__right"
          aria-label="Right"
          onClick={() => steer('right')}
        >
          ▶
        </button>
        <button
          type="button"
          className="g-pad__down"
          aria-label="Down"
          onClick={() => steer('down')}
        >
          ▼
        </button>
      </div>
      <button type="button" className="button button--primary g-wide" onClick={restart}>
        {state.over ? 'Play again' : 'Restart'}
      </button>
    </div>
  );
}
