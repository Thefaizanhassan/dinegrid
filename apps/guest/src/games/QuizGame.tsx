import { useState } from 'react';
import type { GameProps } from './catalogue';
import { QUIZ_CATEGORIES, quizRound, ROUND, type QuizCategory, type QuizQuestion } from './quiz';
import { Status } from './ui';

export default function Quiz({ play }: GameProps) {
  const [category, setCategory] = useState<QuizCategory | null>(null);
  const [round, setRound] = useState<QuizQuestion[]>([]);
  const [index, setIndex] = useState(0);
  const [chosen, setChosen] = useState<string | null>(null);
  const [score, setScore] = useState(0);

  const start = (c: QuizCategory) => {
    setCategory(c);
    setRound(quizRound(c, Math.random));
    setIndex(0);
    setChosen(null);
    setScore(0);
  };

  if (!category) {
    return (
      <div className="g-game">
        <Status>Pick a category: {ROUND} questions a round</Status>
        <div className="quiz__cats">
          {(Object.entries(QUIZ_CATEGORIES) as [QuizCategory, string][]).map(([c, label]) => (
            <button key={c} type="button" className="quiz__cat" onClick={() => start(c)}>
              {label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const q = round[index];
  if (!q) {
    return (
      <div className="g-game">
        <Status tone={score >= 3 ? 'win' : undefined}>
          You scored {score} out of {ROUND}
          {score === ROUND ? ' — perfect!' : score >= 3 ? ' — well done!' : '. Have another go?'}
        </Status>
        <div className="g-row">
          <button type="button" className="button button--primary" onClick={() => start(category)}>
            Play again
          </button>
          <button type="button" className="button" onClick={() => setCategory(null)}>
            Change category
          </button>
        </div>
      </div>
    );
  }

  const answer = (o: string) => {
    if (chosen) return;
    setChosen(o);
    if (o === q.answer) {
      setScore((s) => s + 1);
      play('good');
    } else play('bad');
  };

  return (
    <div className="g-game">
      <p className="quiz__meta">
        {QUIZ_CATEGORIES[category]} · Question {index + 1} of {ROUND} · Score {score}
      </p>
      <h3 className="quiz__q">{q.question}</h3>
      <div className="quiz__options">
        {q.options.map((o) => (
          <button
            key={o}
            type="button"
            className={`quiz__opt${chosen && o === q.answer ? ' quiz__opt--right' : ''}${chosen === o && o !== q.answer ? ' quiz__opt--wrong' : ''}`}
            disabled={Boolean(chosen)}
            onClick={() => answer(o)}
          >
            {o}
          </button>
        ))}
      </div>
      {chosen ? (
        <>
          <Status tone={chosen === q.answer ? 'win' : 'lose'}>
            {chosen === q.answer ? 'Correct!' : `Not quite — the answer is ${q.answer}.`}
          </Status>
          <button
            type="button"
            className="button button--primary g-wide"
            onClick={() => {
              setIndex((i) => i + 1);
              setChosen(null);
            }}
          >
            {index + 1 === ROUND ? 'See your score' : 'Next question'}
          </button>
        </>
      ) : null}
    </div>
  );
}
