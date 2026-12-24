import type { CSSProperties } from 'react';
import { chairPlaces, type SceneTable } from '../lib/home';

/**
 * A dining table and its chairs drawn with CSS 3D transforms (styles `mk-tb` and `mk-chair`
 * in home.css). Shared by the home page's scene and the console's 3D floor (D-229).
 */

export type Vars = CSSProperties & Record<`--${string}`, string | number>;
type Shape = Pick<SceneTable, 'w' | 'd' | 'seats' | 'shape'>;

/** What holds the top up: four legs and an apron for a square table, a pedestal for a round one. */
export function TableBody({ shape }: { shape: Shape['shape'] }) {
  if (shape === 'round') {
    return (
      <>
        <div className="mk-tb__foot" />
        <div className="mk-tb__post mk-tb__post--a" />
        <div className="mk-tb__post mk-tb__post--b" />
        <div className="mk-tb__rim mk-tb__rim--1" />
        <div className="mk-tb__rim mk-tb__rim--2" />
      </>
    );
  }
  return (
    <>
      {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
        <div key={corner} className={`mk-tb__leg mk-tb__leg--${corner}`}>
          <i />
          <i />
        </div>
      ))}
      <div className="mk-tb__front" />
      <div className="mk-tb__side" />
    </>
  );
}

/** A chair at each place: a seat on four short legs with a backrest, facing the table. */
export function Chairs({ table }: { table: Shape }) {
  return (
    <>
      {chairPlaces(table).map((p, i) => (
        <span
          key={i}
          className="mk-chair"
          style={{ left: `${p.x}px`, top: `${p.y}px`, '--turn': `${p.turn}deg` } as Vars}
        >
          <i className="mk-chair__shadow" />
          <i className="mk-chair__seat" />
          <i className="mk-chair__front" />
          <i className="mk-chair__back" />
        </span>
      ))}
    </>
  );
}

/** Place settings on the tabletop, one in front of each chair; shown while guests are there. */
export function Settings({ table }: { table: Shape }) {
  return (
    <>
      {chairPlaces(table).map((p, i) => {
        // Pull each setting from the chair towards the middle of the table.
        const x = p.x + (table.w / 2 - p.x) * 0.42;
        const y = p.y + (table.d / 2 - p.y) * 0.42;
        return (
          <i
            key={i}
            className="mk-tb__set"
            style={{ left: `${x}px`, top: `${y}px`, '--i': i } as Vars}
          />
        );
      })}
    </>
  );
}
