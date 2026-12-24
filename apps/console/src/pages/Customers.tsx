import {
  adjustPointsSchema,
  createCustomerSchema,
  CUSTOMER_NOTE_MAX,
  CUSTOMER_SEGMENTS,
  CUSTOMERS_PAGE,
  FEEDBACK_KIND_LABELS,
  LOYALTY_ENTRY_LABELS,
  LOYALTY_REASON_MAX,
  SEGMENT_HINTS,
  SEGMENT_LABELS,
  updateCustomerSchema,
  type BillCustomerDto,
  type CustomerListDto,
  type CustomerProfileDto,
  type CustomerRowDto,
  type CustomerSegment,
} from '@dinegrid/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  Alert,
  FilterSelect,
  Loading,
  PageHeader,
  Section,
  TextArea,
  TextField,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { formatDate, formatDateTime, formatInr, formatPhone } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';
import { gated, PlanGate } from './inventory/shared';

const PLAN_TEXT = 'Customers, loyalty and coupons are';

function Segments({ of }: { of: CustomerSegment[] }) {
  return of.map((s) => (
    <span key={s} className="segment" title={SEGMENT_HINTS[s]}>
      {SEGMENT_LABELS[s]}
    </span>
  ));
}

/**
 * The restaurant's customers (Task 6.1, D-236): guests who verified their number and people
 * staff added, with their visits, spending, points and groups. Numbers are masked here.
 */
export function CustomersPage() {
  const { can } = useSession();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [segment, setSegment] = useState('');
  const [sort, setSort] = useState('recent');
  const [optedIn, setOptedIn] = useState(false);
  const [older, setOlder] = useState<CustomerRowDto[]>([]);
  const [more, setMore] = useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null,
  });
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);

  const params = new URLSearchParams({ sort, limit: String(CUSTOMERS_PAGE) });
  if (search) params.set('search', search);
  if (segment) params.set('segment', segment);
  if (optedIn) params.set('optedIn', 'true');
  const query = `/tenant/customers?${params}`;
  const load = useLoad(
    async (signal) => {
      const res = await gated(api.get<CustomerListDto>(query, signal));
      setOlder([]);
      return res;
    },
    [query],
  );
  const rows = [...(load.data?.customers ?? []), ...older];
  const total = load.data?.total ?? 0;

  async function showMore() {
    setMore({ busy: true, error: null });
    try {
      const res = await api.get<CustomerListDto>(`${query}&offset=${rows.length}`);
      setOlder([...older, ...res.customers]);
      setMore({ busy: false, error: null });
    } catch (e) {
      setMore({ busy: false, error: errorMessage(e) });
    }
  }

  if (load.data === null) {
    return (
      <>
        <PageHeader title="Customers" />
        <PlanGate what={PLAN_TEXT} />
      </>
    );
  }
  return (
    <>
      <PageHeader title="Customers">
        {can('customer.manage') ? (
          <button type="button" className="primary" onClick={() => setAdding(!adding)}>
            Add a customer
          </button>
        ) : null}
      </PageHeader>
      {adding ? (
        <AddCustomer
          onCancel={() => setAdding(false)}
          onAdded={(id) => void navigate(`/customers/${id}`)}
        />
      ) : null}
      <Section
        title={load.data ? `${total} ${total === 1 ? 'customer' : 'customers'}` : 'Customers'}
        description="Guests who verified their mobile number, and people your team added."
      >
        <div className="toolbar">
          <TextField
            label="Search"
            type="search"
            placeholder="Name or part of the number"
            value={typed}
            maxLength={60}
            onChange={(e) => setTyped(e.target.value)}
          />
          <FilterSelect
            label="Group"
            value={segment}
            onChange={(e) => setSegment(e.target.value)}
            options={[
              ['', 'Everyone'],
              ...CUSTOMER_SEGMENTS.map((s) => [s, SEGMENT_LABELS[s]] as const),
            ]}
          />
          <FilterSelect
            label="Sort by"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            options={[
              ['recent', 'Last visit'],
              ['spent', 'Spending'],
              ['visits', 'Visits'],
            ]}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={optedIn}
              onChange={(e) => setOptedIn(e.target.checked)}
            />
            Agreed to offers
          </label>
        </div>
        {segment ? (
          <p className="small muted">{SEGMENT_HINTS[segment as CustomerSegment]}</p>
        ) : null}
        {load.loading && !load.data ? <Loading /> : null}
        {load.error ? <Alert>{load.error}</Alert> : null}
        {load.data && rows.length === 0 ? (
          <p className="empty">
            {search || segment || optedIn
              ? 'No customer matches.'
              : 'No customers yet. Guests appear here once they verify their number at a table.'}
          </p>
        ) : null}
        {rows.length > 0 ? (
          <table className="table table--stack">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Groups</th>
                <th>Last visit</th>
                <th className="num">Visits</th>
                <th className="num">Spent</th>
                <th className="num">Points</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td data-label="Customer">
                    <Link to={`/customers/${c.id}`}>{c.name ?? 'No name'}</Link>
                    <span className="small muted"> {c.phoneMasked}</span>
                  </td>
                  <td data-label="Groups">
                    {c.segments.length > 0 ? <Segments of={c.segments} /> : '—'}
                  </td>
                  <td data-label="Last visit">{formatDate(c.lastVisitAt)}</td>
                  <td data-label="Visits" className="num">
                    {c.visits}
                  </td>
                  <td data-label="Spent" className="num">
                    {formatInr(c.spentMinor)}
                  </td>
                  <td data-label="Points" className="num">
                    {c.points}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {more.error ? <Alert>{more.error}</Alert> : null}
        {rows.length < total ? (
          <button type="button" disabled={more.busy} onClick={() => void showMore()}>
            {more.busy ? 'Loading…' : 'Show more'}
          </button>
        ) : null}
      </Section>
    </>
  );
}

function AddCustomer({
  onCancel,
  onAdded,
}: {
  onCancel: () => void;
  onAdded: (id: string) => void;
}) {
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const { busy, errors, message, submit } = useSubmit();
  async function save(event: FormEvent) {
    event.preventDefault();
    const res = await submit(createCustomerSchema, { phone, name }, (body) =>
      api.post<{ customer: BillCustomerDto }>('/tenant/customers', body),
    );
    if (res) onAdded(res.customer.id);
  }
  return (
    <form className="panel" onSubmit={(e) => void save(e)} noValidate>
      <h2>Add a customer</h2>
      <p className="small muted">
        Ask them first. If the number is already known, their profile opens instead.
      </p>
      <fieldset disabled={busy}>
        <div className="form-grid">
          <TextField
            label="Mobile number"
            inputMode="tel"
            value={phone}
            error={errors.phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <TextField
            label="Name (optional)"
            value={name}
            error={errors.name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <Alert>{message}</Alert>
        <div className="actions">
          <button type="submit" className="primary">
            {busy ? 'Adding…' : 'Add'}
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}

/** One customer: who they are, what they like, their bills, points and feedback. */
export function CustomerPage() {
  const { id = '' } = useParams();
  const { can, active } = useSession();
  const url = `/tenant/customers/${encodeURIComponent(id)}`;
  const load = useLoad(
    (signal) =>
      gated(api.get<{ customer: CustomerProfileDto }>(url, signal).then((r) => r.customer)),
    [url],
  );
  const c = load.data;
  const manage = can('customer.manage');
  const back = <Link to="/customers">All customers</Link>;
  if (c === null) {
    return (
      <>
        <PageHeader title="Customer" />
        <PlanGate what={PLAN_TEXT} />
      </>
    );
  }
  if (!c) {
    return (
      <>
        <PageHeader title="Customer">{back}</PageHeader>
        {load.error ? <Alert>{load.error}</Alert> : <Loading />}
      </>
    );
  }
  const stats = [
    ['Visits', String(c.visits), `Last ${formatDate(c.lastVisitAt)}`],
    ['Spent', formatInr(c.spentMinor), c.averageMinor ? `${formatInr(c.averageMinor)} a bill` : ''],
    ['Points', String(c.points), c.tier ? `${c.tier} member` : ''],
  ] as const;
  return (
    <>
      <PageHeader title={c.name ?? 'Customer'}>{back}</PageHeader>
      <p>
        <a href={`tel:${c.phone}`}>{formatPhone(c.phone)}</a>
        <span className="muted">
          {' · '}
          {c.verified ? 'Verified by the guest' : 'Added by your team, not verified'} · since{' '}
          {formatDate(c.since)}
          {c.prefersVeg ? ' · prefers vegetarian' : ''}
        </span>
      </p>
      <p>
        <Segments of={c.segments} />
      </p>
      <div className="stats customer-stats">
        {stats.map(([label, value, note]) => (
          <div className="stat" key={label}>
            <span className="stat__label">{label}</span>
            <strong className="stat__value">{value}</strong>
            <span className="stat__note">{note}</span>
          </div>
        ))}
      </div>
      <Section title="Favourite dishes">
        {c.favourites.length === 0 ? (
          <p className="muted">Nothing ordered yet.</p>
        ) : (
          <ul>
            {c.favourites.map((f) => (
              <li key={f.name}>
                {f.name} <span className="muted">× {f.quantity}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {manage ? <Details key={c.id} customer={c} url={url} onSaved={load.setData} /> : null}
      <Section title="Bills">
        {c.bills.length === 0 ? (
          <p className="muted">No bill in their name yet.</p>
        ) : (
          <table className="table table--stack">
            <thead>
              <tr>
                <th>Number</th>
                <th>Outlet</th>
                <th>Issued</th>
                <th>Coupon</th>
                <th>Status</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {c.bills.map((b) => (
                <tr key={b.id}>
                  <td data-label="Number">{b.invoiceNumber}</td>
                  <td data-label="Outlet">{b.branchName}</td>
                  <td data-label="Issued">{formatDateTime(b.issuedAt)}</td>
                  <td data-label="Coupon">{b.couponCode ?? '—'}</td>
                  <td data-label="Status">
                    {{ issued: 'To pay', paid: 'Paid', cancelled: 'Cancelled' }[b.status]}
                  </td>
                  <td data-label="Total" className="num">
                    {formatInr(b.totalMinor)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <Section title="Points">
        {manage ? <Adjust url={url} onSaved={load.setData} /> : null}
        {c.ledger.length === 0 ? (
          <p className="muted">No points yet.</p>
        ) : (
          <table className="table table--stack">
            <thead>
              <tr>
                <th>When</th>
                <th>What</th>
                <th className="num">Points</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {c.ledger.map((e) => (
                <tr key={e.id}>
                  <td data-label="When">{formatDateTime(e.at)}</td>
                  <td data-label="What">
                    {LOYALTY_ENTRY_LABELS[e.kind]}
                    <span className="small muted">
                      {e.invoiceNumber ? ` · bill ${e.invoiceNumber}` : ''}
                      {e.reason ? ` · ${e.reason}` : ''}
                      {e.by ? ` · ${e.by.displayName}` : ''}
                    </span>
                  </td>
                  <td data-label="Points" className="num">
                    {e.points > 0 ? `+${e.points}` : e.points}
                  </td>
                  <td data-label="Balance" className="num">
                    {e.balanceAfter}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      {can('feedback.view') ? (
        <Section title="Feedback">
          {c.feedback.length === 0 ? <p className="muted">None yet.</p> : null}
          <ul className="feedback-list">
            {c.feedback.map((f) => (
              <li key={f.id}>
                {f.rating !== null ? `${f.rating} ★ ` : ''}
                {f.kind ? `${FEEDBACK_KIND_LABELS[f.kind]} ` : ''}
                <span className="small muted">{formatDateTime(f.createdAt)}</span>
                {f.message ? <p>{f.message}</p> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {manage && active?.allBranches ? <Remove url={url} name={c.name} /> : null}
    </>
  );
}

type Saved = (customer: CustomerProfileDto) => void;

function Details({
  customer: c,
  url,
  onSaved,
}: {
  customer: CustomerProfileDto;
  url: string;
  onSaved: Saved;
}) {
  const [name, setName] = useState(c.name ?? '');
  const [note, setNote] = useState(c.note ?? '');
  const [marketingOptIn, setOptIn] = useState(c.marketingOptIn);
  const [done, setDone] = useState(false);
  const { busy, errors, message, submit } = useSubmit();
  async function save(event: FormEvent) {
    event.preventDefault();
    setDone(false);
    const res = await submit(updateCustomerSchema, { name, note, marketingOptIn }, (body) =>
      api.patch<{ customer: CustomerProfileDto }>(url, body),
    );
    if (!res) return;
    onSaved(res.customer);
    setDone(true);
  }
  return (
    <form className="panel" onSubmit={(e) => void save(e)} noValidate>
      <h2>Details</h2>
      <fieldset disabled={busy}>
        <TextField
          label="Name"
          value={name}
          error={errors.name}
          onChange={(e) => setName(e.target.value)}
        />
        <TextArea
          label="Note for your team"
          hint="The customer never sees this. Keep it to what helps you serve them."
          rows={2}
          maxLength={CUSTOMER_NOTE_MAX}
          value={note}
          error={errors.note}
          onChange={(e) => setNote(e.target.value)}
        />
        <label className="check">
          <input
            type="checkbox"
            checked={marketingOptIn}
            onChange={(e) => setOptIn(e.target.checked)}
          />
          Agreed to hear about offers (tick only if they said yes)
        </label>
        <Alert>{message}</Alert>
        {done ? <Alert kind="success">Saved.</Alert> : null}
        <button type="submit" className="primary">
          {busy ? 'Saving…' : 'Save details'}
        </button>
      </fieldset>
    </form>
  );
}

function Adjust({ url, onSaved }: { url: string; onSaved: Saved }) {
  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  // One id per correction: sending it twice after a lost answer counts once.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const { busy, errors, message, submit } = useSubmit();
  async function save(event: FormEvent) {
    event.preventDefault();
    const body = { requestId, points: /^[+-]?\d+$/.test(points) ? Number(points) : NaN, reason };
    const res = await submit(adjustPointsSchema, body, (input) =>
      api.post<{ customer: CustomerProfileDto }>(`${url}/points`, input),
    );
    if (!res) return;
    onSaved(res.customer);
    setPoints('');
    setReason('');
    setRequestId(crypto.randomUUID());
  }
  return (
    <form className="points-form" onSubmit={(e) => void save(e)} noValidate>
      <fieldset disabled={busy}>
        <div className="form-grid">
          <TextField
            label="Correct points by"
            placeholder="50 or -50"
            value={points}
            error={errors.points}
            onChange={(e) => setPoints(e.target.value)}
          />
          <TextField
            label="Reason"
            value={reason}
            maxLength={LOYALTY_REASON_MAX}
            hint="Kept in the activity log"
            error={errors.reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <Alert>{message}</Alert>
        <button type="submit">{busy ? 'Saving…' : 'Correct points'}</button>
      </fieldset>
    </form>
  );
}

function Remove({ url, name }: { url: string; name: string | null }) {
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const { busy, message, submit } = useSubmit();
  async function remove() {
    const res = await submit(null, null, () => api.del<{ deleted: boolean }>(url));
    if (res) void navigate('/customers');
  }
  return (
    <Section
      title="Remove this customer"
      description="When someone asks to be forgotten: their number, name, note and points are deleted for good. Bills stay, without their name."
    >
      <Alert>{message}</Alert>
      {asking ? (
        <div className="actions">
          <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>
            {busy ? 'Removing…' : `Yes, remove ${name ?? 'this customer'} for good`}
          </button>
          <button type="button" disabled={busy} onClick={() => setAsking(false)}>
            Keep
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setAsking(true)}>
          Remove customer
        </button>
      )}
    </Section>
  );
}
