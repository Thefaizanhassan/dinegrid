import { FLOOR_STATUS_TEXT, FLOOR_TABLE_STATUSES, type FloorTableStatus } from '@dinegrid/shared';
import type { CSSProperties } from 'react';
import { formatInr } from '../../lib/format';
import {
  chairPlaces,
  RECEIPT_GST_BPS,
  RECEIPT_LINES,
  receiptBill,
  SCENE_TABLES,
  type SceneTable,
} from '../../lib/home';

/**
 * Product illustrations for the public homepage, drawn with HTML and CSS 3D transforms (no
 * images, no 3D library). They show real DineGrid screens and wording; every scene is
 * decorative (`aria-hidden`) and the page's text says the same thing in words.
 */

type Vars = CSSProperties & Record<`--${string}`, string | number>;

/** The hero: a restaurant floor in 3D, each table lit by its live status. */
export function FloorScene({
  statuses,
  changed,
}: {
  statuses: FloorTableStatus[];
  changed: number | null;
}) {
  return (
    <div className="mk-scene" aria-hidden="true">
      <div className="mk-scene__cam">
        <div className="mk-plate">
          <div className="mk-plate__edge mk-plate__edge--front" />
          <div className="mk-plate__edge mk-plate__edge--side" />
          <div className="mk-plate__rug" />
          {SCENE_TABLES.map((t, i) => {
            const status = statuses[i] ?? 'free';
            const style: Vars = {
              '--x': `${t.x}px`,
              '--y': `${t.y}px`,
              '--w': `${t.w}px`,
              '--d': `${t.d}px`,
            };
            return (
              <div
                key={t.code}
                className={`mk-tb mk-tb--${status} mk-tb--${t.shape}${changed === i ? ' mk-tb--changed' : ''}`}
                style={style}
              >
                <div className="mk-tb__glow" />
                <Chairs table={t} />
                <TableBody shape={t.shape} />
                <div className="mk-tb__top">
                  <Settings table={t} />
                  <span>{t.code}</span>
                </div>
                <div className="mk-tb__pin">
                  <span className="mk-tb__dot" />
                  {t.code} · {FLOOR_STATUS_TEXT[status]}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** What holds the top up: four legs and an apron for a square table, a pedestal for a round one. */
function TableBody({ shape }: { shape: SceneTable['shape'] }) {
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
function Chairs({ table }: { table: SceneTable }) {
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
function Settings({ table }: { table: SceneTable }) {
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

/** The guest's phone: the menu of the table they scanned. */
export function PhoneMock() {
  return (
    <div className="mk-phone" aria-hidden="true">
      <div className="mk-phone__notch" />
      <div className="mk-phone__screen">
        <div className="mk-phone__brand">
          <span className="mk-phone__logo">S</span>
          <div>
            <strong>Spice Route</strong>
            <small>Indiranagar · Table T4</small>
          </div>
        </div>
        <p className="mk-phone__joined">You are at table T4 · 3 people</p>
        <div className="mk-phone__cats">
          <span className="is-on">Starters</span>
          <span>Mains</span>
          <span>Drinks</span>
        </div>
        {[
          ['Paneer Tikka', 'Half · Full', '₹180'],
          ['Chicken Wings', 'Hot · Mild', '₹240'],
          ['Mango Lassi', 'Regular', '₹99'],
        ].map(([name, opts, price], i) => (
          <div key={name} className="mk-phone__dish">
            <span className={`mk-phone__mark${i === 1 ? ' mk-phone__mark--nv' : ''}`} />
            <div>
              <strong>{name}</strong>
              <small>{opts}</small>
            </div>
            <span className="mk-phone__price">{price}</span>
          </div>
        ))}
        <div className="mk-phone__help">
          <span>Call a waiter</span>
          <span>Ask for the bill</span>
        </div>
        <div className="mk-phone__cart">View order · 3 items · ₹519</div>
      </div>
    </div>
  );
}

/** A kitchen ticket as the kitchen display shows it. */
export function TicketCard({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`mk-ticket${compact ? ' mk-ticket--compact' : ''}`} aria-hidden="true">
      <div className="mk-ticket__head">
        <strong>Order #42 · Table T4</strong>
        <small>3 min</small>
      </div>
      <div className="mk-ticket__line">
        <span>2 × Paneer Tikka (Half)</span>
        <em className="mk-k mk-k--ready">Ready</em>
      </div>
      <div className="mk-ticket__line">
        <span>1 × Chicken Wings</span>
        <em className="mk-k mk-k--preparing">Preparing</em>
      </div>
      {compact ? null : (
        <div className="mk-ticket__line">
          <span>1 × Mango Lassi</span>
          <em className="mk-k mk-k--queued">Waiting</em>
        </div>
      )}
      <div className="mk-ticket__foot">Partly ready</div>
    </div>
  );
}

/** A call reaching the table's waiter. */
export function CallToast({ kind = 'bill' }: { kind?: 'bill' | 'call' }) {
  return (
    <div className="mk-toast" aria-hidden="true">
      <span className="mk-toast__ring" />
      <div>
        <strong>
          {kind === 'bill' ? 'Table T7 asks for the bill' : 'Table T2 calls a waiter'}
        </strong>
        <small>
          {kind === 'bill' ? 'Sent to Ravi, T7’s waiter' : 'Sent to Meera, T2’s waiter'}
        </small>
      </div>
      <span className="mk-toast__btn">On my way</span>
    </div>
  );
}

/** The kitchen display in 3D: tickets stacked in station lanes. */
export function KitchenScene() {
  const lanes: { name: string; tickets: [string, string, string][] }[] = [
    {
      name: 'Tandoor',
      tickets: [
        ['#42 · T4', '2 × Paneer Tikka', 'ready'],
        ['#44 · T1', '1 × Tandoori Roti ×4', 'preparing'],
        ['#45 · T6', '1 × Malai Kebab', 'queued'],
      ],
    },
    {
      name: 'Fryer',
      tickets: [
        ['#42 · T4', '1 × Chicken Wings', 'preparing'],
        ['#43 · T7', '2 × Masala Fries', 'ready'],
      ],
    },
    {
      name: 'Bar',
      tickets: [
        ['#42 · T4', '1 × Mango Lassi', 'queued'],
        ['#43 · T7', '3 × Fresh Lime Soda', 'ready'],
        ['#46 · T2', '2 × Masala Chai', 'queued'],
      ],
    },
  ];
  return (
    <div className="mk-kds" aria-hidden="true">
      <div className="mk-kds__cam">
        <div className="mk-kds__stage">
          {lanes.map((lane, l) => (
            <div key={lane.name} className="mk-lane" style={{ '--l': l } as Vars}>
              <div className="mk-lane__name">{lane.name}</div>
              {lane.tickets.map(([head, dish, state], i) => (
                <div key={head + dish} className="mk-chit" style={{ '--i': i } as Vars}>
                  <span className="mk-chit__head">{head}</span>
                  <span className="mk-chit__dish">{dish}</span>
                  <em className={`mk-k mk-k--${state}`}>
                    {state === 'ready' ? 'Ready' : state === 'preparing' ? 'Preparing' : 'Waiting'}
                  </em>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const CONSOLE_FLOOR: [string, FloorTableStatus, string][] = [
  ['T1', 'served', '4 guests · 52 min'],
  ['T2', 'seated', '2 guests · 4 min'],
  ['T3', 'free', '4 seats'],
  ['T4', 'ordered', '1 in the kitchen'],
  ['T5', 'bill_requested', '3 guests · 1 h 10 min'],
  ['T6', 'ordered', '1 waiting'],
  ['T7', 'closed', 'Free again in 3 min'],
  ['T8', 'free', '2 seats'],
];

/** The console's Floor page on a laptop-sized screen. */
export function ConsoleMock() {
  const counts = Object.fromEntries(FLOOR_TABLE_STATUSES.map((s) => [s, 0])) as Record<
    FloorTableStatus,
    number
  >;
  for (const [, s] of CONSOLE_FLOOR) counts[s]++;
  return (
    <div className="mk-console" aria-hidden="true">
      <div className="mk-console__bar">
        <i />
        <i />
        <i />
        <span>dinegrid · Floor</span>
      </div>
      <div className="mk-console__body">
        <aside className="mk-console__side">
          <strong>DineGrid</strong>
          {['Dashboard', 'Counter', 'Orders', 'Kitchen', 'Floor', 'My tables', 'Menu', 'Staff'].map(
            (item) => (
              <span key={item} className={item === 'Floor' ? 'is-on' : undefined}>
                {item}
              </span>
            ),
          )}
        </aside>
        <div className="mk-console__main">
          <div className="mk-console__title">
            <strong>Floor</strong>
            <span className="mk-live">Live</span>
          </div>
          <div className="mk-console__legend">
            {FLOOR_TABLE_STATUSES.map((s) => (
              <span key={s} className={`mk-st mk-st--${s}`}>
                <b>{counts[s]}</b> {FLOOR_STATUS_TEXT[s]}
              </span>
            ))}
          </div>
          <p className="mk-console__floor">Ground floor</p>
          <div className="mk-console__grid">
            {CONSOLE_FLOOR.map(([code, status, detail]) => (
              <div key={code} className={`mk-tile mk-st--${status}`}>
                <div>
                  <b>{code}</b>
                  <span>{FLOOR_STATUS_TEXT[status]}</span>
                </div>
                <small>{detail}</small>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A tax invoice as DineGrid prints it, worked out by the real bill engine. */
export function Receipt() {
  const { totals, payments } = receiptBill();
  const half = `${RECEIPT_GST_BPS / 200}%`;
  return (
    <div className="mk-receipt" aria-hidden="true">
      <div className="mk-receipt__head">
        <b>Spice Route</b>
        <span>Indiranagar · Tax invoice</span>
      </div>
      <dl className="mk-receipt__meta">
        <div>
          <dt>Invoice</dt>
          <dd>BLR01/128</dd>
        </div>
        <div>
          <dt>Table</dt>
          <dd>T4 · 3 guests</dd>
        </div>
      </dl>
      <ul className="mk-receipt__lines">
        {RECEIPT_LINES.map((l) => (
          <li key={l.name}>
            <span>
              {l.qty} × {l.name}
            </span>
            <span>{formatInr(l.qty * l.unitMinor)}</span>
          </li>
        ))}
      </ul>
      <ul className="mk-receipt__sums">
        <li>
          <span>Subtotal</span>
          <span>{formatInr(totals.subtotalMinor)}</span>
        </li>
        <li>
          <span>CGST {half}</span>
          <span>{formatInr(totals.cgstMinor)}</span>
        </li>
        <li>
          <span>SGST {half}</span>
          <span>{formatInr(totals.sgstMinor)}</span>
        </li>
        <li>
          <span>Round off</span>
          <span>{formatInr(totals.roundOffMinor)}</span>
        </li>
        <li className="mk-receipt__total">
          <span>Total</span>
          <span>{formatInr(totals.totalMinor)}</span>
        </li>
      </ul>
      <ul className="mk-receipt__paid">
        <li>
          <span className="mk-receipt__method">UPI</span>
          <span>Share 1 of 2</span>
          <span>{formatInr(payments.upiMinor)}</span>
        </li>
        <li>
          <span className="mk-receipt__method">Cash</span>
          <span>Share 2 of 2</span>
          <span>{formatInr(payments.cashMinor)}</span>
        </li>
      </ul>
      <p className="mk-receipt__foot">Thank you · Visit again</p>
    </div>
  );
}
