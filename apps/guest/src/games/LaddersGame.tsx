import { useEffect, useRef, useState } from 'react';
import type { GameProps } from './catalogue';
import { LADDERS, LAST, laddersMove, SNAKES, squareCell } from './ladders';
import { rollDie } from './rng';
import { Choices, Die, Status, wait } from './ui';

const COLOURS = ['#d64545', '#2f8f4e', '#d9a21b', '#2f6fd6'] as const;
type Setup = 'computer' | 2 | 3 | 4;
type Player = { name: string; computer: boolean; at: number };

function players(setup: Setup): Player[] {
  if (setup === 'computer')
    return [
      { name: 'You', computer: false, at: 0 },
      { name: 'Computer', computer: true, at: 0 },
    ];
  return Array.from({ length: setup }, (_, i) => ({
    name: `Player ${i + 1}`,
    computer: false,
    at: 0,
  }));
}
const centre = (square: number) => {
  const { row, col } = squareCell(square);
  return { x: col + 0.5, y: row + 0.5 };
};

export default function Ladders({ play, active }: GameProps) {
  const [setup, setSetup] = useState<Setup>('computer');
  const [list, setList] = useState(() => players('computer'));
  const [turn, setTurn] = useState(0);
  const [die, setDie] = useState<number | null>(null);
  const [rolling, setRolling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const activeRef = useRef(active);
  activeRef.current = active;
  const gen = useRef(0);
  const winner = list.find((p) => p.at === LAST);
  const me = list[turn];

  const pause = async (ms: number) => {
    await wait(ms);
    while (!activeRef.current) await wait(200);
  };
  const setAt = (i: number, at: number) =>
    setList((l) => l.map((p, j) => (j === i ? { ...p, at } : p)));

  const roll = async () => {
    if (busy || winner || !me) return;
    const g = gen.current;
    setBusy(true);
    setRolling(true);
    play('roll');
    await pause(500);
    if (g !== gen.current) return;
    const n = rollDie(Math.random);
    setRolling(false);
    setDie(n);
    const { path, to } = laddersMove(me.at, n);
    for (const sq of path) {
      await pause(170);
      if (g !== gen.current) return;
      setAt(turn, sq);
      play('move');
    }
    const landed = path[path.length - 1];
    if (!path.length) setNote(`${me.name} rolled ${n}: needs exactly ${LAST - me.at} to finish`);
    else if (landed !== undefined && to !== landed) {
      await pause(250);
      if (g !== gen.current) return;
      setAt(turn, to);
      const up = to > landed;
      play(up ? 'good' : 'bad');
      setNote(`${me.name} ${up ? 'climbed a ladder' : 'slid down a snake'} to ${to}`);
    } else setNote(`${me.name} rolled ${n}`);
    if (to === LAST) {
      play('win');
      setBusy(false);
      return;
    }
    setTurn((t) => (n === 6 ? t : (t + 1) % list.length));
    if (n === 6) setNote((s) => `${s} — a 6, roll again`);
    setBusy(false);
  };

  useEffect(() => {
    if (!me?.computer || busy || winner || !active) return;
    const id = window.setTimeout(() => void roll(), 700);
    return () => window.clearTimeout(id);
  });

  const restart = (s: Setup = setup) => {
    gen.current++;
    setSetup(s);
    setList(players(s));
    setTurn(0);
    setDie(null);
    setRolling(false);
    setBusy(false);
    setNote('');
  };

  return (
    <div className="g-game">
      <Choices
        label="Players"
        value={setup}
        options={[
          ['computer', 'vs Computer'],
          [2, '2 players'],
          [3, '3'],
          [4, '4'],
        ]}
        onChange={restart}
      />
      <ul className="g-seats">
        {list.map((p, i) => (
          <li key={i} className={i === turn && !winner ? 'g-seats--turn' : ''}>
            <span className="g-dot" style={{ background: COLOURS[i] }} aria-hidden="true" />
            {p.name} · {p.at === 0 ? 'start' : p.at}
          </li>
        ))}
      </ul>
      <Status tone={winner ? (winner.computer ? 'lose' : 'win') : undefined}>
        {winner
          ? `${winner.name} ${winner.name === 'You' ? 'win' : 'wins'}!`
          : note || `${me?.name ?? ''} to roll`}
      </Status>
      <div className="ladders">
        {Array.from({ length: LAST }, (_, k) => {
          const sq = k + 1;
          const { row, col } = squareCell(sq);
          return (
            <span
              key={sq}
              className="ladders__sq"
              style={{ gridRow: row + 1, gridColumn: col + 1 }}
            >
              {sq}
            </span>
          );
        })}
        <svg className="ladders__art" viewBox="0 0 10 10" aria-hidden="true">
          {Object.entries(LADDERS).map(([a, b]) => {
            const p = centre(Number(a));
            const q = centre(b);
            const dx = 0.18;
            return (
              <g key={a} className="ladders__ladder">
                <line x1={p.x - dx} y1={p.y} x2={q.x - dx} y2={q.y} />
                <line x1={p.x + dx} y1={p.y} x2={q.x + dx} y2={q.y} />
                {[0.2, 0.4, 0.6, 0.8].map((t) => (
                  <line
                    key={t}
                    x1={p.x - dx + (q.x - p.x) * t}
                    y1={p.y + (q.y - p.y) * t}
                    x2={p.x + dx + (q.x - p.x) * t}
                    y2={p.y + (q.y - p.y) * t}
                  />
                ))}
              </g>
            );
          })}
          {Object.entries(SNAKES).map(([a, b]) => {
            const p = centre(Number(a));
            const q = centre(b);
            const bend = Number(a) % 2 ? 1 : -1;
            const mx = Math.min(9.6, Math.max(0.4, (p.x + q.x) / 2 + bend));
            const my = (p.y + q.y) / 2;
            return (
              <path
                key={a}
                className="ladders__snake"
                d={`M${p.x} ${p.y} Q${mx} ${my} ${q.x} ${q.y}`}
              />
            );
          })}
        </svg>
        {list.map((p, i) => {
          if (p.at === 0) return null;
          const c = centre(p.at);
          return (
            <span
              key={i}
              className="ladders__token"
              style={{
                left: `${(c.x - 0.5 + (i % 2) * 0.35) * 10}%`,
                top: `${(c.y - 0.5 + Math.floor(i / 2) * 0.35) * 10}%`,
                background: COLOURS[i],
              }}
              aria-label={`${p.name} on ${p.at}`}
            />
          );
        })}
      </div>
      <div className="g-row">
        <Die value={die} rolling={rolling} />
        {winner ? (
          <button type="button" className="button button--primary" onClick={() => restart()}>
            Play again
          </button>
        ) : (
          <button
            type="button"
            className="button button--primary"
            disabled={busy || Boolean(me?.computer)}
            onClick={() => void roll()}
          >
            {me?.computer ? 'Computer’s turn' : `Roll for ${me?.name ?? ''}`}
          </button>
        )}
      </div>
    </div>
  );
}
