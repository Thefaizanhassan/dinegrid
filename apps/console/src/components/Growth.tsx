import type { GrowthFiguresDto } from '@dinegrid/shared';
import { formatInr, formatInrShort } from '../lib/format';
import { Icon, type IconName } from './Icon';

/** Charts and tiles for the Super Admin's growth figures. India days and months. */

const DAY_NAMES = { day: 'numeric', month: 'short', timeZone: 'UTC' } as const;

/** "15 Dec" from "2026-12-15"; "Dec 2026" from "2026-12". */
export function periodLabel(period: string) {
  const [y, m, d] = period.split('-').map(Number);
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  return d
    ? date.toLocaleDateString('en-IN', DAY_NAMES)
    : date.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function Tile({
  icon,
  label,
  value,
  note,
}: {
  icon: IconName;
  label: string;
  value: string;
  note?: string | null;
}) {
  return (
    <div className="stat">
      <span className="stat__icon">
        <Icon name={icon} size={18} />
      </span>
      <span className="stat__label">{label}</span>
      <strong className="stat__value">{value}</strong>
      {note ? <span className="stat__note">{note}</span> : null}
    </div>
  );
}

/** One bar a day; the value shows on hover and to screen readers, every 5th day is named. */
export function DailyBars({
  caption,
  days,
  pick,
  money = false,
}: {
  caption: string;
  days: GrowthFiguresDto[];
  pick: (d: GrowthFiguresDto) => number;
  money?: boolean;
}) {
  const values = days.map(pick);
  const peak = Math.max(1, ...values);
  const total = values.reduce((a, b) => a + b, 0);
  return (
    <figure className="trend trend--dense">
      <figcaption>
        {caption}
        <strong>{money ? formatInr(total) : total.toLocaleString('en-IN')}</strong>
      </figcaption>
      <ol
        className="trend__bars"
        style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
      >
        {days.map((d, i) => {
          const value = values[i] ?? 0;
          const text = `${periodLabel(d.period)}: ${money ? formatInr(value) : value}`;
          const last = i === days.length - 1;
          return (
            <li key={d.period} className={last ? 'is-today' : undefined} title={text}>
              <span className="visually-hidden">{text}</span>
              <span
                className="trend__bar"
                aria-hidden="true"
                style={{ height: `${Math.max(2, (value / peak) * 100)}%` }}
              />
              <span className="trend__day" aria-hidden="true">
                {(days.length - 1 - i) % 5 === 0 ? (last ? 'Today' : periodLabel(d.period)) : ''}
              </span>
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

/** Month by month, newest first. */
export function MonthTable({
  months,
  restaurants = false,
}: {
  months: GrowthFiguresDto[];
  restaurants?: boolean;
}) {
  return (
    <table className="table growth-table table--months">
      <thead>
        <tr>
          <th>Month</th>
          <th className="num">Orders</th>
          <th className="num">Sales</th>
          <th className="num">Per order</th>
          {restaurants ? <th className="num">New restaurants</th> : null}
        </tr>
      </thead>
      <tbody>
        {[...months].reverse().map((m) => (
          <tr key={m.period}>
            <td>{periodLabel(m.period)}</td>
            <td className="num">{m.orders.toLocaleString('en-IN')}</td>
            <td className="num">{formatInr(m.salesMinor)}</td>
            <td className="num">
              {m.orders > 0 ? formatInrShort(Math.round(m.salesMinor / m.orders)) : '—'}
            </td>
            {restaurants ? <td className="num">{m.newRestaurants}</td> : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
