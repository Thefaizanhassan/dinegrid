import {
  FEEDBACK_ASPECT_LABELS,
  FEEDBACK_ASPECTS,
  FEEDBACK_KIND_LABELS,
  FEEDBACK_KINDS,
  FEEDBACK_NOTE_MAX,
  FEEDBACK_STATUS_LABELS,
  FEEDBACK_STATUSES,
  REVIEW_LINKS_MAX,
  updateFeedbackSchema,
  updateReviewSettingsSchema,
  type FeedbackDto,
  type FeedbackSummaryDto,
  type ReviewLink,
  type ReviewSettingsDto,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import {
  Alert,
  FilterSelect,
  PageHeader,
  Section,
  SelectField,
  TextArea,
  TextField,
  LoadState,
} from '../components/ui';
import { api, ApiError } from '../lib/api';
import { formatDate, formatDateTime } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';
import { useUnsavedWork } from '../lib/unsaved';
import { useNotice } from '../components/Toast';

/** Reviews and feedback after service (D-228): the section's links, and guests' feedback. */
export function ReviewsPage() {
  const { can } = useSession();
  const load = useLoad((signal) =>
    api.get<{ settings: ReviewSettingsDto }>('/tenant/review-settings', signal),
  );
  return (
    <>
      <PageHeader title="Reviews & feedback" />
      <LoadState of={load} />
      {load.data ? (
        <SettingsForm
          key={load.data.settings.version ?? 0}
          initial={load.data.settings}
          canEdit={can('tenant.profile.manage')}
          onReload={load.reload}
        />
      ) : null}
      {can('feedback.view') ? <Feedback /> : null}
    </>
  );
}

type Form = { enabled: boolean; google: string; instagram: string; links: ReviewLink[] };

const blankToNull = (v: string) => (v.trim() === '' ? null : v.trim());

function SettingsForm({
  initial,
  canEdit,
  onReload,
}: {
  initial: ReviewSettingsDto;
  canEdit: boolean;
  onReload: () => void;
}) {
  const [version, setVersion] = useState(initial.version);
  const [form, setForm] = useState<Form>({
    enabled: initial.enabled,
    google: initial.googleReviewUrl ?? '',
    instagram: initial.instagramUrl ?? '',
    links: initial.links,
  });
  const [start, setStart] = useState(form);
  useUnsavedWork(canEdit && form !== start);
  const setNotice = useNotice();
  const [conflict, setConflict] = useState(false);
  const { busy, errors, message, submit } = useSubmit();

  const setLink = (i: number, patch: Partial<ReviewLink>) =>
    setForm({ ...form, links: form.links.map((l, j) => (j === i ? { ...l, ...patch } : l)) });

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    setConflict(false);
    const body = {
      version,
      enabled: form.enabled,
      googleReviewUrl: blankToNull(form.google),
      instagramUrl: blankToNull(form.instagram),
      links: form.links,
    };
    await submit(updateReviewSettingsSchema, body, async (input) => {
      const res = await api
        .put<{ settings: ReviewSettingsDto }>('/tenant/review-settings', input)
        .catch((error: unknown) => {
          if (error instanceof ApiError && error.code === 'CONFLICT') setConflict(true);
          throw error;
        });
      setVersion(res.settings.version);
      setStart(form);
      setNotice({
        kind: 'success',
        text: res.settings.enabled
          ? 'Saved. Guests see these links once their bill is issued.'
          : 'Saved. The section is turned off.',
      });
    });
  }

  return (
    <form className="panel" onSubmit={onSubmit} noValidate>
      <h2>After-service section</h2>
      <p className="small muted">
        When this is on, guests see your links and a short feedback form on their phone once their
        table&apos;s bill is issued.
      </p>
      <Alert>{message}</Alert>
      {conflict ? (
        <button type="button" onClick={onReload}>
          Load the latest version
        </button>
      ) : null}
      {!canEdit ? (
        <Alert kind="info">Only the owner and restaurant managers can change these.</Alert>
      ) : null}
      <fieldset disabled={!canEdit || busy}>
        <label className="check">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />
          Show reviews and feedback to guests after service
        </label>
        <TextField
          label="Google review link"
          placeholder="https://g.page/r/…/review"
          value={form.google}
          error={errors.googleReviewUrl}
          onChange={(e) => setForm({ ...form, google: e.target.value })}
        />
        <TextField
          label="Instagram link"
          placeholder="https://instagram.com/yourrestaurant"
          value={form.instagram}
          error={errors.instagramUrl}
          onChange={(e) => setForm({ ...form, instagram: e.target.value })}
        />
        <h3>Other links</h3>
        {form.links.map((link, i) => (
          <div className="review-link-row" key={i}>
            <TextField
              label={`Link ${i + 1} name`}
              value={link.label}
              error={errors[`links.${i}.label`]}
              onChange={(e) => setLink(i, { label: e.target.value })}
            />
            <TextField
              label={`Link ${i + 1} address`}
              placeholder="https://"
              value={link.url}
              error={errors[`links.${i}.url`]}
              onChange={(e) => setLink(i, { url: e.target.value })}
            />
            <button
              type="button"
              aria-label={`Remove link ${i + 1}`}
              onClick={() => setForm({ ...form, links: form.links.filter((_, j) => j !== i) })}
            >
              Remove
            </button>
          </div>
        ))}
        {errors.links ? <Alert>{errors.links}</Alert> : null}
        <div className="actions">
          {form.links.length < REVIEW_LINKS_MAX ? (
            <button
              type="button"
              onClick={() => setForm({ ...form, links: [...form.links, { label: '', url: '' }] })}
            >
              Add a link
            </button>
          ) : null}
          {canEdit ? (
            <button type="submit" className="primary">
              {busy ? 'Saving…' : 'Save'}
            </button>
          ) : null}
        </div>
      </fieldset>
    </form>
  );
}

const PAGE = 50;

const stars = (centi: number | null) => (centi === null ? '—' : (centi / 100).toFixed(1));

/** Averages of the last 30 days against the 30 before, and eight weeks of ratings (6.4). */
function Summary({ summary: s }: { summary: FeedbackSummaryDto }) {
  const tiles = [
    ['Overall', s.last30.overall, s.previous30.overall],
    ...FEEDBACK_ASPECTS.map(
      (a) => [FEEDBACK_ASPECT_LABELS[a], s.last30[a], s.previous30[a]] as const,
    ),
  ] as const;
  const most = Math.max(...s.stars, 1);
  return (
    <section className="panel" aria-labelledby="ratings-title">
      <h2 id="ratings-title">Ratings, last 30 days</h2>
      <div className="stats">
        {tiles.map(([label, now, before]) => (
          <div className="stat" key={label}>
            <span className="stat__label">{label}</span>
            <strong className="stat__value">{stars(now)}</strong>
            <span className="stat__note">
              {before === null ? 'No rating in the 30 days before' : `${stars(before)} before`}
            </span>
          </div>
        ))}
        <div className="stat">
          <span className="stat__label">Open complaints</span>
          <strong className="stat__value">{s.openComplaints}</strong>
          <span className="stat__note">{s.last30.count} feedback in 30 days</span>
        </div>
      </div>
      <div className="ratings">
        <table className="table">
          <caption>How many of each rating</caption>
          <tbody>
            {[5, 4, 3, 2, 1].map((n) => {
              const count = s.stars[n - 1] ?? 0;
              return (
                <tr key={n}>
                  <th scope="row">{n} ★</th>
                  <td className="ratings__bar">
                    <span style={{ width: `${(count / most) * 100}%` }} />
                  </td>
                  <td className="num">{count}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <table className="table">
          <caption>Week by week</caption>
          <thead>
            <tr>
              <th>From</th>
              <th className="num">Feedback</th>
              <th className="num">Average</th>
            </tr>
          </thead>
          <tbody>
            {s.weeks.map((w) => (
              <tr key={w.start}>
                <td>{formatDate(w.start)}</td>
                <td className="num">{w.count}</td>
                <td className="num">{stars(w.averageCenti)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Feedback() {
  const { can } = useSession();
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [older, setOlder] = useState<FeedbackDto[]>([]);
  const [canMore, setCanMore] = useState(false);
  const [more, setMore] = useState<string | null>(null);
  const summary = useLoad((signal) =>
    api
      .get<{ summary: FeedbackSummaryDto }>('/tenant/feedback/summary', signal)
      .then((r) => r.summary),
  );
  const query = `/tenant/feedback?limit=${PAGE}${kind ? `&kind=${kind}` : ''}${status ? `&status=${status}` : ''}`;
  const load = useLoad(
    async (signal) => {
      const { feedback } = await api.get<{ feedback: FeedbackDto[] }>(query, signal);
      setOlder([]);
      setCanMore(feedback.length === PAGE);
      return feedback;
    },
    [query],
  );
  const all = [...(load.data ?? []), ...older];

  async function loadMore() {
    const last = all.at(-1);
    if (!last) return;
    setMore(null);
    try {
      const res = await api.get<{ feedback: FeedbackDto[] }>(`${query}&before=${last.createdAt}`);
      setOlder([...older, ...res.feedback]);
      setCanMore(res.feedback.length === PAGE);
    } catch {
      setMore('Could not load older feedback.');
    }
  }

  function saved(next: FeedbackDto) {
    const swap = (list: FeedbackDto[]) => list.map((f) => (f.id === next.id ? next : f));
    load.setData(swap(load.data ?? []));
    setOlder(swap(older));
    summary.refresh();
  }

  return (
    <>
      <LoadState of={summary} />
      {summary.data ? <Summary summary={summary.data} /> : null}
      <Section
        title="Guest feedback"
        actions={
          <>
            <FilterSelect
              label="Kind"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
              options={[
                ['', 'All'],
                ...FEEDBACK_KINDS.map((k) => [k, FEEDBACK_KIND_LABELS[k]] as const),
              ]}
            />
            <FilterSelect
              label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              options={[
                ['', 'All'],
                ...FEEDBACK_STATUSES.map((k) => [k, FEEDBACK_STATUS_LABELS[k]] as const),
              ]}
            />
          </>
        }
      >
        <LoadState of={load} />
        {load.data && all.length === 0 ? (
          <p className="muted">
            {kind || status
              ? 'No feedback matches these filters.'
              : 'No feedback yet. It appears here as guests send it.'}
          </p>
        ) : null}
        {all.length > 0 ? (
          <ul className="feedback-list">
            {all.map((f) => (
              <FeedbackItem
                key={f.id}
                feedback={f}
                canEdit={can('feedback.manage')}
                onSaved={saved}
              />
            ))}
          </ul>
        ) : null}
        <Alert>{more}</Alert>
        {canMore ? (
          <button type="button" onClick={() => void loadMore()}>
            Show older
          </button>
        ) : null}
      </Section>
    </>
  );
}

function FeedbackItem({
  feedback: f,
  canEdit,
  onSaved,
}: {
  feedback: FeedbackDto;
  canEdit: boolean;
  onSaved: (next: FeedbackDto) => void;
}) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<string>(f.status);
  const [note, setNote] = useState(f.note ?? '');
  const { busy, errors, message, submit } = useSubmit();
  const parts = FEEDBACK_ASPECTS.filter((a) => f[a] !== null);

  async function save(event: FormEvent) {
    event.preventDefault();
    const res = await submit(updateFeedbackSchema, { version: f.version, status, note }, (body) =>
      api.patch<{ feedback: FeedbackDto }>(`/tenant/feedback/${f.id}`, body),
    );
    if (!res) return;
    onSaved(res.feedback);
    setOpen(false);
  }

  return (
    <li>
      <div className="feedback-list__head">
        {f.rating !== null ? (
          <span className="feedback-stars" aria-label={`${f.rating} out of 5`}>
            {'★'.repeat(f.rating)}
            {'☆'.repeat(5 - f.rating)}
          </span>
        ) : null}
        {f.kind ? <strong>{FEEDBACK_KIND_LABELS[f.kind]}</strong> : null}
        <span className="small muted">
          {f.guestName ?? 'Guest'} · {f.branch.name}
          {f.table ? ` · ${f.table.code}` : ''} · {formatDateTime(f.createdAt)}
        </span>
        <span className={`badge badge--${f.status === 'resolved' ? 'active' : 'pending'}`}>
          {FEEDBACK_STATUS_LABELS[f.status]}
        </span>
      </div>
      {parts.length > 0 ? (
        <p className="small muted">
          {parts.map((a) => `${FEEDBACK_ASPECT_LABELS[a]} ${f[a]}/5`).join(' · ')}
        </p>
      ) : null}
      {f.message ? <p>{f.message}</p> : null}
      {f.note ? (
        <p className="small">
          <strong>Note:</strong> {f.note}
        </p>
      ) : null}
      {f.handledBy ? (
        <p className="small muted">
          {f.handledBy.displayName}, {formatDateTime(f.handledAt)}
        </p>
      ) : null}
      {canEdit && !open ? (
        <button
          type="button"
          className="small"
          onClick={() => {
            setStatus(f.status);
            setNote(f.note ?? '');
            setOpen(true);
          }}
        >
          Follow up
        </button>
      ) : null}
      {open ? (
        <form onSubmit={(e) => void save(e)} noValidate>
          <fieldset disabled={busy}>
            <SelectField
              label="Status"
              value={status}
              error={errors.status}
              onChange={(e) => setStatus(e.target.value)}
              options={FEEDBACK_STATUSES.map((s) => [s, FEEDBACK_STATUS_LABELS[s]] as const)}
            />
            <TextArea
              label="Internal note"
              hint="Only your team sees this"
              rows={2}
              maxLength={FEEDBACK_NOTE_MAX}
              value={note}
              error={errors.note}
              onChange={(e) => setNote(e.target.value)}
            />
            <Alert>{message}</Alert>
            <div className="actions">
              <button type="submit" className="primary">
                {busy ? 'Saving…' : 'Save follow-up'}
              </button>
              <button type="button" onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      ) : null}
    </li>
  );
}
