import {
  bpsToPercent,
  couponTerms,
  createCouponSchema,
  LOYALTY_TIERS_MAX,
  updateCouponSchema,
  updateLoyaltySettingsSchema,
  type BranchDto,
  type CouponDto,
  type LoyaltySettingsDto,
} from '@dinegrid/shared';
import { useRef, useState, type FormEvent } from 'react';
import { ScopePicker } from '../components/ScopePicker';
import {
  Alert,
  FilterSelect,
  PageHeader,
  Section,
  SelectField,
  TextField,
  LoadState,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import {
  dateInputToEndOfDayIst,
  formatInr,
  inputToMinor,
  minorToInput,
  msToDateInput,
} from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { percentToBps } from '../lib/menu';
import { gated, PlanGate } from './inventory/shared';
import { useUnsavedWork } from '../lib/unsaved';
import { useNotice } from '../components/Toast';

const DAY_MS = 86_400_000;
/** What was typed as a number for the schema to judge: anything else fails its check. */
const number = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v) : NaN);
const orNull = <T,>(v: string, read: (v: string) => T) => (v.trim() === '' ? null : read(v));
const money = (v: string) => inputToMinor(v) ?? NaN;

/** The loyalty programme and coupons (Tasks 6.2 and 6.3), for the whole restaurant. */
export function LoyaltyPage() {
  const load = useLoad((signal) =>
    gated(
      api
        .get<{ settings: LoyaltySettingsDto }>('/tenant/loyalty-settings', signal)
        .then((r) => r.settings),
    ),
  );
  return (
    <>
      <PageHeader title="Loyalty & coupons" />
      <LoadState of={load} />
      {load.data === null ? <PlanGate what="Customers, loyalty and coupons are" /> : null}
      {load.data ? (
        <>
          <Programme key={load.data.version ?? 0} initial={load.data} onSaved={load.setData} />
          <Coupons />
        </>
      ) : null}
    </>
  );
}

function Programme({
  initial,
  onSaved,
}: {
  initial: LoyaltySettingsDto;
  onSaved: (s: LoyaltySettingsDto) => void;
}) {
  const [form, setForm] = useState({
    enabled: initial.enabled,
    points: String(initial.pointsPer100),
    value: minorToInput(initial.pointValueMinor),
    min: String(initial.minRedeemPoints),
    share: bpsToPercent(initial.maxRedeemBps),
    tiers: initial.tiers.map((t) => ({
      name: t.name,
      from: minorToInput(t.fromSpendMinor),
      percent: String(t.earnPercent),
    })),
  });
  const start = useRef(form);
  useUnsavedWork(form !== start.current);
  const setNotice = useNotice();
  const { busy, errors, message, submit } = useSubmit();
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const setTier = (i: number, patch: Partial<(typeof form.tiers)[number]>) =>
    set({ tiers: form.tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)) });
  const worth = inputToMinor(form.value);

  async function save(event: FormEvent) {
    event.preventDefault();
    const body = {
      version: initial.version,
      enabled: form.enabled,
      pointsPer100: number(form.points),
      pointValueMinor: money(form.value),
      minRedeemPoints: number(form.min),
      maxRedeemBps: percentToBps(form.share) ?? NaN,
      tiers: form.tiers.map((t) => ({
        name: t.name,
        fromSpendMinor: money(t.from),
        earnPercent: number(t.percent),
      })),
    };
    const res = await submit(updateLoyaltySettingsSchema, body, (input) =>
      api.put<{ settings: LoyaltySettingsDto }>('/tenant/loyalty-settings', input),
    );
    if (res) {
      setNotice({ kind: 'success', text: 'Programme saved.' });
      onSaved(res.settings);
    }
  }

  return (
    <form className="panel" onSubmit={(e) => void save(e)} noValidate>
      <h2>Points</h2>
      <p className="small muted">
        Customers earn points when a bill in their name is paid in full, and staff can take points
        off a bill. A refund takes back what it earned.
        {worth !== null && number(form.points) > 0
          ? ` Now: ₹100 spent gives ${form.points} points, worth ${formatInr(worth * number(form.points))}.`
          : ''}
      </p>
      <fieldset disabled={busy}>
        <label className="check">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
          />
          Run the loyalty programme
        </label>
        <div className="form-grid">
          <TextField
            label="Points per ₹100 paid"
            inputMode="numeric"
            value={form.points}
            error={errors.pointsPer100}
            onChange={(e) => set({ points: e.target.value })}
          />
          <TextField
            label="A point is worth (₹)"
            inputMode="decimal"
            value={form.value}
            error={errors.pointValueMinor}
            onChange={(e) => set({ value: e.target.value })}
          />
          <TextField
            label="Fewest points to use at once"
            inputMode="numeric"
            value={form.min}
            error={errors.minRedeemPoints}
            onChange={(e) => set({ min: e.target.value })}
          />
          <TextField
            label="Most of a bill points can pay (%)"
            inputMode="decimal"
            value={form.share}
            error={errors.maxRedeemBps}
            onChange={(e) => set({ share: e.target.value })}
          />
        </div>
        <h3>Membership tiers</h3>
        <p className="small muted">
          Reached by total spending, highest last. A tier earns faster: 150 means one and a half
          times the points.
        </p>
        {form.tiers.map((t, i) => (
          <div className="tier-row" key={i}>
            <TextField
              label={`Tier ${i + 1} name`}
              value={t.name}
              error={errors[`tiers.${i}.name`]}
              onChange={(e) => setTier(i, { name: e.target.value })}
            />
            <TextField
              label="From spending (₹)"
              inputMode="decimal"
              value={t.from}
              error={errors[`tiers.${i}.fromSpendMinor`]}
              onChange={(e) => setTier(i, { from: e.target.value })}
            />
            <TextField
              label="Earns (%)"
              inputMode="numeric"
              value={t.percent}
              error={errors[`tiers.${i}.earnPercent`]}
              onChange={(e) => setTier(i, { percent: e.target.value })}
            />
            <button
              type="button"
              aria-label={`Remove tier ${i + 1}`}
              onClick={() => set({ tiers: form.tiers.filter((_, j) => j !== i) })}
            >
              Remove
            </button>
          </div>
        ))}
        <Alert>{errors.tiers}</Alert>
        <Alert>{message}</Alert>
        <div className="actions">
          {form.tiers.length < LOYALTY_TIERS_MAX ? (
            <button
              type="button"
              onClick={() =>
                set({ tiers: [...form.tiers, { name: '', from: '', percent: '125' }] })
              }
            >
              Add a tier
            </button>
          ) : null}
          <button type="submit" className="primary">
            {busy ? 'Saving…' : 'Save programme'}
          </button>
          {initial.updatedAt ? (
            <span className="small muted">
              Saved {new Date(initial.updatedAt).toLocaleString('en-IN')}
            </span>
          ) : null}
        </div>
      </fieldset>
    </form>
  );
}

function Coupons() {
  const [status, setStatus] = useState<'active' | 'archived'>('active');
  const [editing, setEditing] = useState<CouponDto | 'new' | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useLoad(
    (signal) =>
      api
        .get<{ coupons: CouponDto[] }>(`/tenant/coupons?status=${status}`, signal)
        .then((r) => r.coupons),
    [status],
  );
  const branches = useLoad((signal) =>
    api.get<{ branches: BranchDto[] }>('/tenant/branches', signal).then((r) => r.branches),
  );
  const list = load.data ?? [];

  async function move(c: CouponDto) {
    setBusy(c.id);
    setFailed(null);
    try {
      await api.post(`/tenant/coupons/${c.id}/${c.status === 'active' ? 'archive' : 'restore'}`);
      load.setData(list.filter((x) => x.id !== c.id));
    } catch (e) {
      setFailed(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const terms = (c: CouponDto) => {
    const names = c.branchIds?.map((id) => branches.data?.find((b) => b.id === id)?.name ?? '…');
    return names ? `${couponTerms(c)} · only ${names.join(', ')}` : couponTerms(c);
  };

  return (
    <Section
      title="Coupons"
      description="Staff type the code on the bill; the server checks it and takes the amount off."
      actions={
        <>
          <FilterSelect
            label="Show"
            value={status}
            onChange={(e) => setStatus(e.target.value as 'active' | 'archived')}
            options={[
              ['active', 'Active'],
              ['archived', 'Archived'],
            ]}
          />
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            Add a coupon
          </button>
        </>
      }
    >
      {editing ? (
        <CouponForm
          key={editing === 'new' ? 'new' : editing.id}
          coupon={editing === 'new' ? null : editing}
          branches={branches.data ?? []}
          onCancel={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            if (saved.status !== status) return setStatus(saved.status);
            const known = list.some((c) => c.id === saved.id);
            load.setData(
              known ? list.map((c) => (c.id === saved.id ? saved : c)) : [saved, ...list],
            );
          }}
        />
      ) : null}
      <LoadState of={load} />
      <Alert>{failed}</Alert>
      {load.data && list.length === 0 ? (
        <p className="empty">{status === 'active' ? 'No coupons yet.' : 'No archived coupons.'}</p>
      ) : null}
      {list.length > 0 ? (
        <table className="table table--stack">
          <thead>
            <tr>
              <th>Code</th>
              <th>Terms</th>
              <th>Guests see it</th>
              <th className="num">Used</th>
              <th className="num">Given</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id}>
                <td data-label="Code">
                  <strong>{c.code}</strong>
                </td>
                <td data-label="Terms">
                  {c.description}
                  <br />
                  <span className="small muted">{terms(c)}</span>
                </td>
                <td data-label="Guests see it">{c.showToGuests ? 'Yes' : 'No'}</td>
                <td data-label="Used" className="num">
                  {c.uses}
                  {c.totalLimit !== null ? ` of ${c.totalLimit}` : ''}
                </td>
                <td data-label="Given" className="num">
                  {formatInr(c.discountMinor)}
                </td>
                <td>
                  <div className="actions">
                    {c.status === 'active' ? (
                      <button type="button" className="small" onClick={() => setEditing(c)}>
                        Edit
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="small"
                      disabled={busy !== null}
                      onClick={() => void move(c)}
                    >
                      {c.status === 'active' ? 'Archive' : 'Restore'}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </Section>
  );
}

function CouponForm({
  coupon,
  branches,
  onCancel,
  onSaved,
}: {
  coupon: CouponDto | null;
  branches: BranchDto[];
  onCancel: () => void;
  onSaved: (c: CouponDto) => void;
}) {
  const amount = (minor: number | null | undefined) => (minor ? minorToInput(minor) : '');
  const [form, setForm] = useState({
    code: coupon?.code ?? '',
    description: coupon?.description ?? '',
    kind: coupon?.kind ?? 'percent',
    percent: coupon?.percentBps ? bpsToPercent(coupon.percentBps) : '',
    amount: amount(coupon?.amountMinor),
    cap: amount(coupon?.maxDiscountMinor),
    min: amount(coupon?.minSubtotalMinor),
    from: msToDateInput(coupon?.startsAt),
    to: msToDateInput(coupon?.endsAt),
    total: coupon?.totalLimit ? String(coupon.totalLimit) : '',
    each: coupon?.perCustomerLimit ? String(coupon.perCustomerLimit) : '',
    branchIds: coupon?.branchIds ?? null,
    showToGuests: coupon?.showToGuests ?? true,
  });
  const { busy, errors, message, submit } = useSubmit();
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const percent = form.kind === 'percent';

  async function save(event: FormEvent) {
    event.preventDefault();
    const firstDay = dateInputToEndOfDayIst(form.from);
    const fields = {
      description: form.description,
      kind: form.kind,
      percentBps: percent ? orNull(form.percent, (v) => percentToBps(v) ?? NaN) : null,
      amountMinor: percent ? null : orNull(form.amount, money),
      maxDiscountMinor: percent ? orNull(form.cap, money) : null,
      minSubtotalMinor: orNull(form.min, money) ?? 0,
      startsAt: firstDay === null ? null : firstDay + 1000 - DAY_MS,
      endsAt: dateInputToEndOfDayIst(form.to),
      totalLimit: orNull(form.total, number),
      perCustomerLimit: orNull(form.each, number),
      branchIds: form.branchIds,
      showToGuests: form.showToGuests,
    };
    const res = coupon
      ? await submit(updateCouponSchema, { version: coupon.version, ...fields }, (body) =>
          api.put<{ coupon: CouponDto }>(`/tenant/coupons/${coupon.id}`, body),
        )
      : await submit(createCouponSchema, { code: form.code, ...fields }, (body) =>
          api.post<{ coupon: CouponDto }>('/tenant/coupons', body),
        );
    if (res) onSaved(res.coupon);
  }

  return (
    <form className="card" onSubmit={(e) => void save(e)} noValidate>
      <h3>{coupon ? `Edit ${coupon.code}` : 'New coupon'}</h3>
      <fieldset disabled={busy}>
        <div className="form-grid">
          {coupon ? null : (
            <TextField
              label="Code"
              placeholder="WELCOME10"
              autoCapitalize="characters"
              value={form.code}
              error={errors.code}
              onChange={(e) => set({ code: e.target.value })}
            />
          )}
          <TextField
            label="What it gives, for guests"
            placeholder="10 % off your first visit"
            value={form.description}
            error={errors.description}
            onChange={(e) => set({ description: e.target.value })}
          />
          <SelectField
            label="Kind"
            value={form.kind}
            onChange={(e) => set({ kind: e.target.value as 'percent' | 'amount' })}
            options={[
              ['percent', 'Percentage off'],
              ['amount', 'Amount off'],
            ]}
          />
          {percent ? (
            <>
              <TextField
                label="Percent off (%)"
                inputMode="decimal"
                value={form.percent}
                error={errors.percentBps}
                onChange={(e) => set({ percent: e.target.value })}
              />
              <TextField
                label="At most (₹, optional)"
                inputMode="decimal"
                value={form.cap}
                error={errors.maxDiscountMinor}
                onChange={(e) => set({ cap: e.target.value })}
              />
            </>
          ) : (
            <TextField
              label="Amount off (₹)"
              inputMode="decimal"
              value={form.amount}
              error={errors.amountMinor}
              onChange={(e) => set({ amount: e.target.value })}
            />
          )}
          <TextField
            label="Items must come to (₹, optional)"
            inputMode="decimal"
            value={form.min}
            error={errors.minSubtotalMinor}
            onChange={(e) => set({ min: e.target.value })}
          />
          <TextField
            label="First day (optional)"
            type="date"
            value={form.from}
            error={errors.startsAt}
            onChange={(e) => set({ from: e.target.value })}
          />
          <TextField
            label="Last day (optional)"
            type="date"
            value={form.to}
            error={errors.endsAt}
            onChange={(e) => set({ to: e.target.value })}
          />
          <TextField
            label="Uses in all (optional)"
            inputMode="numeric"
            value={form.total}
            error={errors.totalLimit}
            onChange={(e) => set({ total: e.target.value })}
          />
          <TextField
            label="Uses per customer (optional)"
            inputMode="numeric"
            hint="Needs the customer on the bill"
            value={form.each}
            error={errors.perCustomerLimit}
            onChange={(e) => set({ each: e.target.value })}
          />
        </div>
        {branches.length > 1 || form.branchIds ? (
          <ScopePicker
            branches={branches}
            allowAll
            allBranches={form.branchIds === null}
            branchIds={form.branchIds ?? []}
            error={errors.branchIds}
            onChange={(v) => set({ branchIds: v.allBranches ? null : v.branchIds })}
          />
        ) : null}
        <label className="check">
          <input
            type="checkbox"
            checked={form.showToGuests}
            onChange={(e) => set({ showToGuests: e.target.checked })}
          />
          Show it to guests at the table
        </label>
        <Alert>{message}</Alert>
        <div className="actions">
          <button type="submit" className="primary">
            {busy ? 'Saving…' : 'Save coupon'}
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}
