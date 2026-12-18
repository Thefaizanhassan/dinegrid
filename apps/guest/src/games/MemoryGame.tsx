import { useCallback, useEffect, useState } from 'react';
import type { GameProps } from './catalogue';
import { deal, MEMORY_LEVELS, type MemoryLevel } from './memory';
import { useInterval } from './sound';
import { Choices, Scores, Status } from './ui';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export default function Memory({ play, active }: GameProps) {
  const [level, setLevel] = useState<MemoryLevel>('easy');
  const [cards, setCards] = useState(() => deal('easy', Math.random));
  const [open, setOpen] = useState<number[]>([]);
  const [matched, setMatched] = useState<ReadonlySet<number>>(new Set());
  const [attempts, setAttempts] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const started = attempts > 0 || open.length > 0;
  const done = matched.size === cards.length;

  useInterval(
    useCallback(() => setSeconds((s) => s + 1), []),
    1000,
    active && started && !done,
  );

  useEffect(() => {
    if (open.length !== 2) return;
    const [a, b] = open as [number, number];
    const same = cards[a]?.food === cards[b]?.food;
    const id = window.setTimeout(
      () => {
        if (same) setMatched((m) => new Set([...m, a, b]));
        setOpen([]);
      },
      same ? 250 : 800,
    );
    return () => window.clearTimeout(id);
  }, [open, cards]);

  const flip = (i: number) => {
    if (open.length === 2 || open.includes(i) || matched.has(i)) return;
    const next = [...open, i];
    setOpen(next);
    if (next.length === 2) {
      setAttempts((n) => n + 1);
      const [a, b] = next as [number, number];
      const pair = cards[a]?.food === cards[b]?.food;
      play(pair ? (matched.size + 2 === cards.length ? 'win' : 'good') : 'move');
    } else play('tap');
  };
  const restart = (l: MemoryLevel = level) => {
    setLevel(l);
    setCards(deal(l, Math.random));
    setOpen([]);
    setMatched(new Set());
    setAttempts(0);
    setSeconds(0);
  };

  return (
    <div className="g-game">
      <Choices
        label="Difficulty"
        value={level}
        options={[
          ['easy', 'Easy'],
          ['medium', 'Medium'],
          ['hard', 'Hard'],
        ]}
        onChange={restart}
      />
      <Scores
        items={[
          ['Time', clock(seconds)],
          ['Attempts', attempts],
          ['Pairs', `${matched.size / 2}/${cards.length / 2}`],
        ]}
      />
      <Status tone={done ? 'win' : undefined}>
        {done
          ? `All pairs found in ${clock(seconds)} with ${attempts} attempts!`
          : 'Turn over two cards to find a pair'}
      </Status>
      <div
        className="memory"
        style={{ gridTemplateColumns: `repeat(${MEMORY_LEVELS[level].columns}, 1fr)` }}
      >
        {cards.map((c, i) => {
          const shown = open.includes(i) || matched.has(i);
          return (
            <button
              key={c.id}
              type="button"
              className={`memory__card${shown ? ' memory__card--up' : ''}${matched.has(i) ? ' memory__card--done' : ''}`}
              aria-label={shown ? c.food : `Card ${i + 1}, face down`}
              disabled={matched.has(i)}
              onClick={() => flip(i)}
            >
              <span className="memory__face" aria-hidden="true">
                {shown ? c.food : ''}
              </span>
            </button>
          );
        })}
      </div>
      <button type="button" className="button button--primary g-wide" onClick={() => restart()}>
        {done ? 'Play again' : 'Restart'}
      </button>
    </div>
  );
}
