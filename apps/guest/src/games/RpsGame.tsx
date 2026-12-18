import { useState } from 'react';
import type { GameProps } from './catalogue';
import { pick } from './rng';
import { HAND_ICON, HANDS, rpsResult, type Hand } from './rps';
import { Choices, Scores, Status } from './ui';

type Mode = 'computer' | 'two';
const label = (h: Hand) => h.charAt(0).toUpperCase() + h.slice(1);

export default function Rps({ play }: GameProps) {
  const [mode, setMode] = useState<Mode>('computer');
  const [first, setFirst] = useState<Hand | null>(null);
  const [round, setRound] = useState<{ a: Hand; b: Hand } | null>(null);
  const [score, setScore] = useState({ a: 0, b: 0, draw: 0 });
  const names = mode === 'computer' ? ['You', 'Computer'] : ['Player 1', 'Player 2'];

  const settle = (a: Hand, b: Hand) => {
    const r = rpsResult(a, b);
    setRound({ a, b });
    setFirst(null);
    setScore((s) =>
      r === 'win'
        ? { ...s, a: s.a + 1 }
        : r === 'lose'
          ? { ...s, b: s.b + 1 }
          : { ...s, draw: s.draw + 1 },
    );
    play(r === 'draw' ? 'move' : r === 'win' || mode === 'two' ? 'win' : 'bad');
  };
  const choose = (h: Hand) => {
    if (mode === 'computer') return settle(h, pick(HANDS, Math.random) ?? 'rock');
    if (!first) {
      setFirst(h);
      setRound(null);
      play('tap');
    } else settle(first, h);
  };
  const r = round ? rpsResult(round.a, round.b) : null;
  const chooser = mode === 'two' ? (first ? names[1] : names[0]) : 'You';

  return (
    <div className="g-game">
      <Choices
        label="Play against"
        value={mode}
        options={[
          ['computer', 'vs Computer'],
          ['two', '2 players'],
        ]}
        onChange={(m) => {
          setMode(m);
          setFirst(null);
          setRound(null);
          setScore({ a: 0, b: 0, draw: 0 });
        }}
      />
      <Scores
        items={[
          [names[0] ?? '', score.a],
          ['Draws', score.draw],
          [names[1] ?? '', score.b],
        ]}
      />
      {round ? (
        <div className="rps__duel" aria-hidden="true">
          <span className="rps__hand">{HAND_ICON[round.a]}</span>
          <span className="rps__vs">vs</span>
          <span className="rps__hand rps__hand--b">{HAND_ICON[round.b]}</span>
        </div>
      ) : null}
      <Status tone={r === 'win' ? 'win' : r === 'lose' && mode === 'computer' ? 'lose' : undefined}>
        {round && r
          ? `${label(round.a)} vs ${label(round.b)}: ${r === 'draw' ? 'a draw' : `${r === 'win' ? names[0] : names[1]} ${mode === 'computer' && r === 'win' ? 'win' : 'wins'}`}.`
          : mode === 'two'
            ? `${chooser}, pick in secret${first ? ' (Player 1 has chosen)' : ''}`
            : 'Pick your hand'}
      </Status>
      <div className="rps__hands">
        {HANDS.map((h) => (
          <button key={h} type="button" className="rps__pick" onClick={() => choose(h)}>
            <span aria-hidden="true">{HAND_ICON[h]}</span>
            {label(h)}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="button g-wide"
        onClick={() => {
          setScore({ a: 0, b: 0, draw: 0 });
          setRound(null);
          setFirst(null);
        }}
      >
        Rematch (reset scores)
      </button>
    </div>
  );
}
