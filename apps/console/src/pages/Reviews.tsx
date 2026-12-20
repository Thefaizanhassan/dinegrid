import {
  REVIEW_LINKS_MAX,
  updateReviewSettingsSchema,
  type FeedbackDto,
  type ReviewLink,
  type ReviewSettingsDto,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Alert, Loading, PageHeader, TextField } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';

/** Reviews and feedback after service (D-228): the section's links, and guests' feedback. */
export function ReviewsPage() {
  const { can } = useSession();
  const load = useLoad((signal) =>
    api.get<{ settings: ReviewSettingsDto }>('/tenant/review-settings', signal),
  );
  return (
    <>
      <PageHeader title="Reviews & feedback" />
      {load.loading && !load.data ? <Loading /> : null}
      {load.error ? <Alert>{load.error}</Alert> : null}
      {load.data ? (
        <SettingsForm
          key={load.data.settings.version ?? 0}
          initial={load.data.settings}
          canEdit={can('tenant.profile.manage')}
          onReload={load.reload}
        />
      ) : null}
      {can('feedback.view') ? <FeedbackList /> : null}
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
  const [notice, setNotice] = useState<string | null>(null);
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
      setNotice(
        res.settings.enabled
          ? 'Saved. Guests see these links once their bill is issued.'
          : 'Saved. The section is turned off.',
      );
    });
  }

  return (
    <form className="panel" onSubmit={onSubmit} noValidate>
      <h2>After-service section</h2>
      <p className="small muted">
        When this is on, guests see your links and a short feedback form on their phone once their
        table&apos;s bill is issued.
      </p>
      {notice ? <Alert kind="success">{notice}</Alert> : null}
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
          <button type="submit" className="primary">
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

const PAGE = 50;

function FeedbackList() {
  const [older, setOlder] = useState<FeedbackDto[]>([]);
  const [more, setMore] = useState<string | null>(null);
  const load = useLoad((signal) =>
    api.get<{ feedback: FeedbackDto[] }>(`/tenant/feedback?limit=${PAGE}`, signal),
  );
  const first = load.data?.feedback ?? [];
  const all = [...first, ...older];
  const last = all.at(-1);
  const canMore = all.length > 0 && all.length % PAGE === 0;

  async function loadMore() {
    if (!last) return;
    setMore(null);
    try {
      const res = await api.get<{ feedback: FeedbackDto[] }>(
        `/tenant/feedback?limit=${PAGE}&before=${last.createdAt}`,
      );
      setOlder([...older, ...res.feedback]);
    } catch {
      setMore('Could not load older feedback.');
    }
  }

  return (
    <section className="panel">
      <h2>Guest feedback</h2>
      {load.loading && !load.data ? <Loading /> : null}
      {load.error ? <Alert>{load.error}</Alert> : null}
      {load.data && all.length === 0 ? (
        <p className="muted">No feedback yet. It appears here as guests send it.</p>
      ) : null}
      {all.length > 0 ? (
        <ul className="feedback-list">
          {all.map((f) => (
            <li key={f.id}>
              <div className="feedback-list__head">
                {f.rating !== null ? (
                  <span className="feedback-stars" aria-label={`${f.rating} out of 5`}>
                    {'★'.repeat(f.rating)}
                    {'☆'.repeat(5 - f.rating)}
                  </span>
                ) : null}
                <span className="small muted">
                  {f.guestName ?? 'Guest'} · {f.branch.name}
                  {f.table ? ` · ${f.table.code}` : ''} · {formatDateTime(f.createdAt)}
                </span>
              </div>
              {f.message ? <p>{f.message}</p> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <Alert>{more}</Alert>
      {canMore ? (
        <button type="button" onClick={() => void loadMore()}>
          Show older
        </button>
      ) : null}
    </section>
  );
}
