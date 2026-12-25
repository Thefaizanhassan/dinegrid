import type { BillHistoryDto, BillHistoryRowDto } from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../lib/api';
import { billStatusLabel, customerText } from '../lib/bills';
import { formatDateTime, formatInr } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { Alert, Loading, TextField } from './ui';

type Filter = { from: string; to: string; search: string };
const NO_FILTER: Filter = { from: '', to: '', search: '' };

function path(branchId: string, f: Filter, offset: number): string {
  const query = new URLSearchParams();
  if (f.from) query.set('from', f.from);
  if (f.to) query.set('to', f.to);
  if (f.search.trim()) query.set('search', f.search.trim());
  if (offset > 0) query.set('offset', String(offset));
  return `/tenant/branches/${branchId}/bills?${query}`;
}

/** Every bill the outlet issued, newest first (D-247), to open or print again. */
export function BillHistory({
  branchId,
  version,
  onOpen,
}: {
  branchId: string;
  version: number;
  onOpen: (diningSessionId: string) => void;
}) {
  const [typed, setTyped] = useState<Filter>(NO_FILTER);
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [more, setMore] = useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null,
  });
  const data = useLoad(
    (signal) => api.get<BillHistoryDto>(path(branchId, filter, 0), signal),
    [branchId, filter, version],
  );
  const rows: BillHistoryRowDto[] = data.data?.bills ?? [];

  function search(e: FormEvent) {
    e.preventDefault();
    setMore({ busy: false, error: null });
    setFilter(typed);
  }

  async function older() {
    if (!data.data) return;
    setMore({ busy: true, error: null });
    try {
      const next = await api.get<BillHistoryDto>(path(branchId, filter, rows.length));
      const seen = new Set(rows.map((r) => r.id));
      data.setData({
        bills: [...rows, ...next.bills.filter((b) => !seen.has(b.id))],
        hasMore: next.hasMore,
      });
      setMore({ busy: false, error: null });
    } catch (error) {
      setMore({ busy: false, error: errorMessage(error) });
    }
  }

  return (
    <section className="bills__today" aria-labelledby="bill-history-title">
      <h2 id="bill-history-title">Previous bills</h2>
      <form className="toolbar" onSubmit={search}>
        <TextField
          label="From"
          type="date"
          value={typed.from}
          {...(typed.to ? { max: typed.to } : {})}
          onChange={(e) => setTyped({ ...typed, from: e.target.value })}
        />
        <TextField
          label="To"
          type="date"
          value={typed.to}
          {...(typed.from ? { min: typed.from } : {})}
          onChange={(e) => setTyped({ ...typed, to: e.target.value })}
        />
        <TextField
          label="Find a bill"
          type="search"
          value={typed.search}
          maxLength={60}
          placeholder="Number, table, name or mobile"
          onChange={(e) => setTyped({ ...typed, search: e.target.value })}
        />
        <button type="submit">Search</button>
      </form>
      {data.loading ? <Loading /> : null}
      {data.error ? <Alert>{data.error}</Alert> : null}
      {data.data && rows.length === 0 ? <p className="empty">No bill matches.</p> : null}
      {rows.length > 0 ? (
        <table className="table table--stack">
          <thead>
            <tr>
              <th>Number</th>
              <th>Issued</th>
              <th>Table</th>
              <th>Customer</th>
              <th className="num">Total</th>
              <th className="num">Due</th>
              <th>Status</th>
              <th aria-label="Print" />
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td>
                  <button type="button" className="link" onClick={() => onOpen(b.diningSessionId)}>
                    {b.number}
                  </button>
                </td>
                <td>{formatDateTime(b.issuedAt)}</td>
                <td>{b.tableCode}</td>
                <td>{customerText(b.customer) ?? '—'}</td>
                <td className="num">{formatInr(b.totalMinor)}</td>
                <td className="num">{formatInr(b.dueMinor)}</td>
                <td>{billStatusLabel(b)}</td>
                <td className="row-actions">
                  <Link className="button small" to={`/bills/${b.id}/print`}>
                    Print
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {more.error ? <Alert>{more.error}</Alert> : null}
      {data.data?.hasMore ? (
        <button type="button" disabled={more.busy} onClick={() => void older()}>
          {more.busy ? 'Loading…' : 'Show older bills'}
        </button>
      ) : null}
    </section>
  );
}
