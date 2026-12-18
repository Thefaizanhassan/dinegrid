import { useEffect, useState } from 'react';
import type { GameProps } from './catalogue';
import { computerMove, outcome, type Cell, type Level, type Mark } from './tictactoe';
import { Choices, Scores, Status } from './ui';

type Mode = 'computer' | 'two';
const empty = (): Cell[] => Array<Cell>(9).fill(null);

export default function TicTacToe({ play, active }: GameProps) {
  const [mode, setMode] = useState<Mode>('computer');
  const [level, setLevel] = useState<Level>('medium');
  const [board, setBoard] = useState(empty);
  const [first, setFirst] = useState<Mark>('X');
  const [score, setScore] = useState({ X: 0, O: 0, draw: 0 });
  const result = outcome(board);
  const filled = board.filter(Boolean).length;
  const turn: Mark = (first === 'X') === (filled % 2 === 0) ? 'X' : 'O';
  const computersTurn = mode === 'computer' && turn === 'O' && !result;

  const place = (i: number) => {
    if (board[i] || result) return;
    const next = [...board];
    next[i] = turn;
    setBoard(next);
    const o = outcome(next);
    if (o) {
      setScore((s) => ({ ...s, [o.winner]: s[o.winner] + 1 }));
      play(o.winner === 'draw' ? 'move' : mode === 'computer' && o.winner === 'O' ? 'bad' : 'win');
    } else play('tap');
  };

  useEffect(() => {
    if (!computersTurn || !active) return;
    const id = window.setTimeout(() => place(computerMove(board, 'O', level, Math.random)), 450);
    return () => window.clearTimeout(id);
  });

  const restart = (nextFirst: Mark = first === 'X' ? 'O' : 'X') => {
    setBoard(empty());
    setFirst(nextFirst);
  };
  const names = mode === 'computer' ? { X: 'You', O: 'Computer' } : { X: 'X', O: 'O' };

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
          setScore({ X: 0, O: 0, draw: 0 });
          restart('X');
        }}
      />
      {mode === 'computer' ? (
        <Choices
          label="Difficulty"
          value={level}
          options={[
            ['easy', 'Easy'],
            ['medium', 'Medium'],
            ['hard', 'Hard'],
          ]}
          onChange={(l) => {
            setLevel(l);
            restart('X');
          }}
        />
      ) : null}
      <Scores
        items={[
          [names.X, score.X],
          ['Draws', score.draw],
          [names.O, score.O],
        ]}
      />
      <Status
        tone={
          result && result.winner !== 'draw'
            ? mode === 'computer' && result.winner === 'O'
              ? 'lose'
              : 'win'
            : undefined
        }
      >
        {!result
          ? computersTurn
            ? 'Computer is thinking…'
            : mode === 'computer'
              ? 'Your turn (X)'
              : `${turn}’s turn`
          : result.winner === 'draw'
            ? 'It’s a draw!'
            : `${names[result.winner]} ${mode === 'computer' && result.winner === 'X' ? 'win' : 'wins'}!`}
      </Status>
      <div className="ttt" role="grid" aria-label="Board">
        {board.map((c, i) => (
          <button
            key={i}
            type="button"
            className={`ttt__cell${result && 'line' in result && result.line.includes(i) ? ' ttt__cell--win' : ''}`}
            aria-label={`Square ${i + 1}${c ? `, ${c}` : ''}`}
            disabled={Boolean(c) || Boolean(result) || computersTurn}
            onClick={() => place(i)}
          >
            {c ? (
              <span className={`ttt__mark ttt__mark--${c}`}>{c === 'X' ? '✕' : '◯'}</span>
            ) : null}
          </button>
        ))}
      </div>
      <button type="button" className="button button--primary g-wide" onClick={() => restart()}>
        {result ? 'Rematch' : 'Restart'}
      </button>
    </div>
  );
}
