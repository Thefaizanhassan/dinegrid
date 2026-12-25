import { useState } from 'react';
import { Section } from '../../components/ui';
import { cellText, type ReportTable } from '../../lib/reports';

/** Rows shown before "Show all"; the CSV file always has every row. */
const ROWS_SHOWN = 15;

export function Figures({
  items,
}: {
  items: { label: string; value: string; note?: string | undefined }[];
}) {
  return (
    <div className="stats report-stats">
      {items.map((s) => (
        <div className="stat" key={s.label}>
          <span className="stat__label">{s.label}</span>
          <strong className="stat__value">{s.value}</strong>
          {s.note ? <span className="stat__note">{s.note}</span> : null}
        </div>
      ))}
    </div>
  );
}

export function ReportSection({ table: t }: { table: ReportTable }) {
  const [all, setAll] = useState(false);
  const rows = all ? t.rows : t.rows.slice(0, ROWS_SHOWN);
  return (
    <Section title={t.title} description={t.description}>
      {t.rows.length === 0 ? (
        <p className="empty">{t.empty}</p>
      ) : (
        <div className="report-table">
          <table className="table table--stack">
            <thead>
              <tr>
                {t.columns.map((c) => (
                  <th key={c.label} className={c.kind === 'text' ? undefined : 'num'}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {t.columns.map((c, j) => (
                    <td key={c.label} className={c.kind === 'text' ? undefined : 'num'}>
                      {cellText(r[j] ?? null, c.kind)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {t.rows.length > ROWS_SHOWN ? (
        <button type="button" className="no-print" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${t.rows.length}`}
        </button>
      ) : null}
    </Section>
  );
}

/** Bars with the value on hover and for screen readers; a few of them are named below. */
export function Bars({
  caption,
  bars,
}: {
  caption: string;
  bars: { key: string; label: string; full: string; value: number; text: string }[];
}) {
  const peak = Math.max(1, ...bars.map((b) => b.value));
  const every = Math.ceil(bars.length / 8);
  return (
    <figure className="trend trend--dense report-bars">
      <figcaption>{caption}</figcaption>
      <ol
        className="trend__bars"
        style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}
      >
        {bars.map((b, i) => (
          <li
            key={b.key}
            className={b.value === peak ? 'is-today' : undefined}
            title={`${b.full}: ${b.text}`}
          >
            <span className="visually-hidden">{`${b.full}: ${b.text}`}</span>
            <span
              className="trend__bar"
              aria-hidden="true"
              style={{ height: `${Math.max(2, (b.value / peak) * 100)}%` }}
            />
            <span className="trend__day" aria-hidden="true">
              {i % every === 0 ? b.label : '\u00a0'}
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}
