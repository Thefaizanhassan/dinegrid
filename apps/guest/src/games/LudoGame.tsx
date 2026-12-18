import { useEffect, useRef, useState } from 'react';
import type { GameProps } from './catalogue';
import {
  cellOf,
  COLOUR_NAMES,
  COLOURS,
  COLUMN_CELLS,
  computerPick,
  current,
  isThirdSix,
  move,
  movable,
  newLudo,
  pass,
  RING_CELLS,
  SAFE,
  seatsFor,
  START,
  type Colour,
} from './ludo';
import { rollDie } from './rng';
import { Choices, Die, Status, wait } from './ui';

type Setup = 'c1' | 'c3' | 2 | 3 | 4;
const SEATS: Record<string, [number, number]> = {
  c1: [2, 1],
  c3: [4, 3],
  2: [2, 0],
  3: [3, 0],
  4: [4, 0],
};
const U = 100 / 15;
const YARD_AT: Record<Colour, [number, number]> = {
  red: [0, 0],
  green: [0, 9],
  yellow: [9, 9],
  blue: [9, 0],
};
const startColour = new Map(COLOURS.map((c) => [START[c], c] as const));

type Phase =
  { kind: 'roll' } | { kind: 'busy' } | { kind: 'pick'; roll: number; options: number[] };

export default function Ludo({ play, active }: GameProps) {
  const [setup, setSetup] = useState<Setup>('c1');
  const [s, setS] = useState(() => newLudo(seatsFor(2, 1)));
  const [phase, setPhase] = useState<Phase>({ kind: 'roll' });
  const [die, setDie] = useState<number | null>(null);
  const [rolling, setRolling] = useState(false);
  const [walk, setWalk] = useState<{ colour: Colour; token: number; progress: number } | null>(
    null,
  );
  const [note, setNote] = useState('');
  const sRef = useRef(s);
  sRef.current = s;
  const activeRef = useRef(active);
  activeRef.current = active;
  const gen = useRef(0);
  const seat = current(s);

  const pause = async (ms: number) => {
    await wait(ms);
    while (!activeRef.current) await wait(200);
  };

  const doMove = async (token: number, roll: number) => {
    const g = gen.current;
    const st = sRef.current;
    const me = current(st);
    const from = st.tokens[me.colour][token] ?? -1;
    setPhase({ kind: 'busy' });
    if (from >= 0) {
      for (let p = from + 1; p < from + roll; p++) {
        setWalk({ colour: me.colour, token, progress: p });
        play('move');
        await pause(150);
        if (g !== gen.current) return;
      }
    }
    const r = move(st, token, roll);
    setWalk(null);
    setS(r.state);
    if (r.state.winner) {
      play('win');
      setNote('');
    } else if (r.captured.length) {
      play('good');
      setNote(
        `${me.name} captured ${r.captured.map((c) => COLOUR_NAMES[c.colour]).join(', ')} — roll again`,
      );
    } else if (r.home) {
      play('good');
      setNote(`${me.name} got a token home — roll again`);
    } else {
      play('move');
      setNote(r.again ? `${me.name} rolled a 6 — roll again` : '');
    }
    setPhase({ kind: 'roll' });
  };

  const doRoll = async () => {
    const g = gen.current;
    const st = sRef.current;
    const me = current(st);
    setPhase({ kind: 'busy' });
    setRolling(true);
    play('roll');
    await pause(500);
    if (g !== gen.current) return;
    const roll = rollDie(Math.random);
    setRolling(false);
    setDie(roll);
    if (isThirdSix(st, roll)) {
      setNote(`${me.name} rolled a third 6 — turn over`);
      await pause(900);
      if (g !== gen.current) return;
      setS(pass(st));
      setPhase({ kind: 'roll' });
      return;
    }
    const options = movable(st, me.colour, roll);
    if (!options.length) {
      setNote(`${me.name} rolled ${roll} — no move`);
      await pause(900);
      if (g !== gen.current) return;
      setS(pass(st));
      setPhase({ kind: 'roll' });
      return;
    }
    if (me.kind === 'computer') {
      await pause(350);
      if (g !== gen.current) return;
      return doMove(computerPick(st, roll, Math.random), roll);
    }
    const [only] = options;
    if (options.length === 1 && only !== undefined) return doMove(only, roll);
    setNote(`${me.name} rolled ${roll} — tap a glowing token`);
    setPhase({ kind: 'pick', roll, options });
  };

  useEffect(() => {
    if (phase.kind !== 'roll' || s.winner || seat.kind !== 'computer' || !active) return;
    const id = window.setTimeout(() => void doRoll(), 650);
    return () => window.clearTimeout(id);
  });

  const restart = (next: Setup = setup) => {
    gen.current++;
    const [players, computers] = SEATS[String(next)] ?? [2, 1];
    setSetup(next);
    setS(newLudo(seatsFor(players, computers)));
    setPhase({ kind: 'roll' });
    setDie(null);
    setRolling(false);
    setWalk(null);
    setNote('');
  };

  const winner = s.winner ? s.seats.find((x) => x.colour === s.winner) : undefined;
  const tokens = s.seats.flatMap(({ colour }) =>
    (s.tokens[colour] ?? []).map((p, token) => {
      const progress = walk && walk.colour === colour && walk.token === token ? walk.progress : p;
      return { colour, token, progress, cell: cellOf(colour, progress, token) };
    }),
  );
  const stack = new Map<string, number>();

  return (
    <div className="g-game">
      <Choices
        label="Players"
        value={setup}
        options={[
          ['c1', 'vs Computer'],
          ['c3', 'vs 3 Computers'],
          [2, '2 players'],
          [3, '3'],
          [4, '4'],
        ]}
        onChange={restart}
      />
      <ul className="g-seats">
        {s.seats.map((x, i) => (
          <li key={x.colour} className={i === s.turn && !s.winner ? 'g-seats--turn' : ''}>
            <span className={`g-dot ludo--${x.colour}`} aria-hidden="true" />
            {x.name} · {(s.tokens[x.colour] ?? []).filter((p) => p === 56).length}/4 home
          </li>
        ))}
      </ul>
      <Status tone={winner ? (winner.kind === 'computer' ? 'lose' : 'win') : undefined}>
        {winner
          ? `${winner.name} (${COLOUR_NAMES[winner.colour]}) ${winner.name === 'You' ? 'win' : 'wins'}!`
          : note || `${seat.name} (${COLOUR_NAMES[seat.colour]}) to roll`}
      </Status>
      <div className="ludo" role="group" aria-label="Ludo board">
        {COLOURS.map((c) => {
          const [r, col] = YARD_AT[c];
          return (
            <span
              key={c}
              className={`ludo__yard ludo--${c}`}
              style={{ top: `${r * U}%`, left: `${col * U}%` }}
            >
              <span className="ludo__yard-in" />
            </span>
          );
        })}
        {RING_CELLS.map(([r, c], i) => {
          const owner = startColour.get(i);
          return (
            <span
              key={`r${i}`}
              className={`ludo__sq${owner ? ` ludo--${owner}` : ''}`}
              style={{ top: `${r * U}%`, left: `${c * U}%` }}
            >
              {SAFE.has(i) && !owner ? '★' : ''}
            </span>
          );
        })}
        {COLOURS.flatMap((c) =>
          COLUMN_CELLS[c].map(([r, col], i) => (
            <span
              key={`${c}${i}`}
              className={`ludo__sq ludo--${c}`}
              style={{ top: `${r * U}%`, left: `${col * U}%` }}
            />
          )),
        )}
        <span className="ludo__centre" />
        {tokens.map(({ colour, token, progress, cell: [r, c] }) => {
          const key = `${r},${c}`;
          const n = stack.get(key) ?? 0;
          stack.set(key, n + 1);
          const pickable =
            phase.kind === 'pick' && seat.colour === colour && phase.options.includes(token);
          return (
            <button
              key={`${colour}${token}`}
              type="button"
              className={`ludo__token ludo--${colour}${pickable ? ' ludo__token--pick' : ''}`}
              style={{
                top: `${(r + 0.12 + n * 0.12) * U}%`,
                left: `${(c + 0.12 + n * 0.12) * U}%`,
              }}
              disabled={!pickable}
              aria-label={`${COLOUR_NAMES[colour]} token ${token + 1}, ${progress < 0 ? 'in the yard' : progress >= 56 ? 'home' : `${progress} steps along`}`}
              onClick={() => phase.kind === 'pick' && void doMove(token, phase.roll)}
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
            disabled={phase.kind !== 'roll' || seat.kind === 'computer'}
            onClick={() => void doRoll()}
          >
            {seat.kind === 'computer' ? 'Computer’s turn' : `Roll for ${seat.name}`}
          </button>
        )}
        <button type="button" className="button" onClick={() => restart()}>
          Restart
        </button>
      </div>
    </div>
  );
}
