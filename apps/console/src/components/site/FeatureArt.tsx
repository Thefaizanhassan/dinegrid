import { MEMBERSHIP_ROLES } from '@dinegrid/shared';
import type { ReactNode } from 'react';
import type { FeatureArt as Art } from '../../lib/site-features';
import { QrCode } from '../QrCode';
import {
  CallToast,
  ConsoleMock,
  KitchenScene,
  PhoneMock,
  Receipt,
  TicketCard,
  Window,
} from '../home/Scenes';

/** Rows of a drawn screen: what stands left, what stands right, and how the right is marked. */
type Row = readonly [string, string, ('on' | 'fire' | 'ok' | 'plain')?];

function Rows({ rows, total }: { rows: readonly Row[]; total?: Row }) {
  return (
    <ul className="mk-mini">
      {rows.map(([left, right, mark]) => (
        <li key={left}>
          <b>{left}</b>
          {mark ? <span className={`mk-chip is-${mark}`}>{right}</span> : <span>{right}</span>}
        </li>
      ))}
      {total ? (
        <li className="mk-mini__total">
          <b>{total[0]}</b>
          <span>{total[1]}</span>
        </li>
      ) : null}
    </ul>
  );
}

const ROLE_SCREENS: readonly Row[] = [
  ['Owner', 'Everything', 'on'],
  ['Branch manager', 'One outlet', 'plain'],
  ['Counter', 'Orders and bills', 'plain'],
  ['Waiter', 'My tables', 'plain'],
  ['Kitchen staff', 'Kitchen', 'plain'],
];

const ART: Record<Art, { label: string; draw: () => ReactNode }> = {
  phone: {
    label: 'a guest’s phone with the menu of table T4 and an order of three items',
    draw: () => <PhoneMock />,
  },
  area: {
    label:
      'an outlet with a circle of 200 metres around it: a phone inside can order, one outside cannot',
    draw: () => (
      <div className="mk-area" aria-hidden="true">
        <i className="mk-area__ring" />
        <span className="mk-area__outlet">Your outlet</span>
        <span className="mk-area__phone mk-area__phone--in">Can order</span>
        <span className="mk-area__phone mk-area__phone--out">Too far away</span>
        <span className="mk-area__radius">200 m</span>
      </div>
    ),
  },
  menu: {
    label: 'the menu page with four dishes, one of them sold out',
    draw: () => (
      <Window title="Menu · Starters">
        <Rows
          rows={[
            ['Paneer Tikka', 'Half ₹180 · Full ₹320'],
            ['Chicken Wings', '₹240'],
            ['Hara Bhara Kebab', 'Sold out', 'fire'],
            ['Masala Papad', '₹60'],
          ]}
        />
      </Window>
    ),
  },
  design: {
    label: 'the guest menu design page with its four templates',
    draw: () => (
      <Window title="Guest menu design">
        <div className="mk-templates">
          {['Classic', 'Neon Chaat', 'Thali Royale', 'Ticket Counter'].map((name, i) => (
            <div key={name} className={`mk-template mk-template--${i}`}>
              <i />
              <i />
              <i />
              <span>{name}</span>
            </div>
          ))}
        </div>
      </Window>
    ),
  },
  qr: {
    label: 'a printed QR card for table T4',
    draw: () => (
      <div className="mk-qr mk-qr--big" aria-hidden="true">
        <QrCode value="https://dinegrid.app/" label="" size={190} />
        <span>Table T4 · Scan to order</span>
      </div>
    ),
  },
  counter: {
    label: 'the counter with orders from a phone, a waiter and Swiggy',
    draw: () => (
      <Window title="Counter">
        <Rows
          rows={[
            ['#42 · Table T4 · phone', 'New', 'fire'],
            ['#41 · Table T7 · waiter', 'Confirmed', 'ok'],
            ['#40 · Swiggy', 'In the kitchen', 'plain'],
            ['#39 · Table T1 · phone', 'Served', 'plain'],
          ]}
        />
      </Window>
    ),
  },
  kitchen: {
    label: 'kitchen tickets in lanes, one for each station',
    draw: () => <KitchenScene />,
  },
  call: {
    label: 'calls of two tables on the phones of their waiters',
    draw: () => (
      <div className="mk-stack" aria-hidden="true">
        <CallToast kind="call" />
        <CallToast />
        <TicketCard compact />
      </div>
    ),
  },
  floor: {
    label: 'the floor page, with a tile for every table and a count of each state',
    draw: () => <ConsoleMock />,
  },
  bill: {
    label: 'a GST invoice, split between UPI and cash',
    draw: () => <Receipt />,
  },
  offers: {
    label: 'a customer’s profile with visits, points and a coupon',
    draw: () => (
      <Window title="Customers · Asha">
        <Rows
          rows={[
            ['Visits', '14'],
            ['Favourite dish', 'Paneer Tikka'],
            ['Points', '320 · Gold', 'on'],
            ['Coupon WEEKDAY10', '10% off', 'ok'],
          ]}
        />
      </Window>
    ),
  },
  reports: {
    label: 'a sales report by hour with the busiest hour marked',
    draw: () => (
      <Window title="Reports · Busy hours">
        <div className="mk-bars">
          {[18, 34, 62, 40, 22, 30, 58, 100, 84, 46].map((h, i) => (
            <i key={i} className={h === 100 ? 'is-top' : undefined} style={{ height: `${h}%` }} />
          ))}
        </div>
        <div className="mk-bars__scale">
          <span>12 noon</span>
          <span>Busiest: 7 to 8 pm</span>
          <span>10 pm</span>
        </div>
      </Window>
    ),
  },
  outlets: {
    label: 'one restaurant with three outlets',
    draw: () => (
      <Window title="Outlets">
        <Rows
          rows={[
            ['Indiranagar · BLR-01', '12 tables', 'on'],
            ['Koramangala · BLR-02', '18 tables', 'plain'],
            ['Airport kiosk · BLR-03', '4 tables', 'plain'],
          ]}
          total={['One menu, one account', '3 outlets']}
        />
      </Window>
    ),
  },
  staff: {
    label: `five of the ${MEMBERSHIP_ROLES.length} staff roles and the screens each works in`,
    draw: () => (
      <Window title="Staff">
        <Rows rows={ROLE_SCREENS} />
      </Window>
    ),
  },
  stock: {
    label: 'stock at an outlet, with one ingredient running low',
    draw: () => (
      <Window title="Inventory · Indiranagar">
        <Rows
          rows={[
            ['Paneer', '6.4 kg', 'ok'],
            ['Chicken', '11.2 kg', 'ok'],
            ['Mango pulp', '0.8 kg · low', 'fire'],
          ]}
          total={['Paneer Tikka · Half', 'costs ₹62.25']}
        />
      </Window>
    ),
  },
};

/** A drawing of the product for a feature. All names and figures in it are made up. */
export function FeatureArt({ art }: { art: Art }) {
  const { label, draw } = ART[art];
  return (
    <figure className={`mk-art mk-art--${art}`}>
      {draw()}
      <figcaption className="mk-sr">Illustration: {label}.</figcaption>
    </figure>
  );
}
