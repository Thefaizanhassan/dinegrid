import { lazy, type ComponentType } from 'react';
import type { Play } from './sound';

export type GameProps = { play: Play; active: boolean };
export type GameEntry = {
  id: string;
  name: string;
  icon: string;
  blurb: string;
  load: ComponentType<GameProps>;
};

/** Each game is its own chunk, downloaded only when a guest opens it. */
export const GAMES: readonly GameEntry[] = [
  {
    id: 'tictactoe',
    name: 'Tic-Tac-Toe',
    icon: '❌',
    blurb: 'Two players or the computer',
    load: lazy(() => import('./TicTacToeGame')),
  },
  {
    id: 'ludo',
    name: 'Ludo',
    icon: '🎲',
    blurb: '2–4 players or the computer',
    load: lazy(() => import('./LudoGame')),
  },
  {
    id: 'snake',
    name: 'Snake',
    icon: '🐍',
    blurb: 'Eat, grow, don’t crash',
    load: lazy(() => import('./SnakeGame')),
  },
  {
    id: 'ladders',
    name: 'Snakes & Ladders',
    icon: '🪜',
    blurb: '2–4 players',
    load: lazy(() => import('./LaddersGame')),
  },
  {
    id: 'rps',
    name: 'Rock Paper Scissors',
    icon: '✊',
    blurb: 'Best of luck',
    load: lazy(() => import('./RpsGame')),
  },
  {
    id: 'memory',
    name: 'Memory Match',
    icon: '🍕',
    blurb: 'Find the food pairs',
    load: lazy(() => import('./MemoryGame')),
  },
  {
    id: 'merge',
    name: 'Merge Kitchen',
    icon: '🍳',
    blurb: 'Slide and cook up a feast',
    load: lazy(() => import('./MergeGame')),
  },
  {
    id: 'quiz',
    name: 'Quick Quiz',
    icon: '❓',
    blurb: 'Five questions',
    load: lazy(() => import('./QuizGame')),
  },
];
