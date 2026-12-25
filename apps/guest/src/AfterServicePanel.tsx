import {
  FEEDBACK_ASPECT_LABELS,
  FEEDBACK_ASPECTS,
  FEEDBACK_KIND_LABELS,
  FEEDBACK_KINDS,
  FEEDBACK_MESSAGE_MAX,
  submitFeedbackSchema,
  type FeedbackAspect,
  type FeedbackKind,
  type GuestAfterServiceDto,
} from '@dinegrid/shared';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { getJson, sendJson } from './api';
import { Freshness } from './fresh';

/**
 * After service (D-228): once the table's bill is issued, and only if the restaurant turned
 * the section on, its review links and a short feedback form (once per guest per sitting).
 * `version` changes when a live update says something at the table changed.
 */
export function AfterServicePanel({ version }: { version: number }) {
  const [data, setData] = useState<GuestAfterServiceDto | null>(null);
  const [rating, setRating] = useState<number | null>(null);
  const [aspects, setAspects] = useState<Record<FeedbackAspect, number | null>>({
    food: null,
    service: null,
    ambience: null,
  });
  const [kind, setKind] = useState<FeedbackKind | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fresh = useRef(new Freshness()).current;
  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setData(
          await fresh.read(() => getJson<GuestAfterServiceDto>('/guest/after-service', signal)),
        );
      } catch {
        // Nothing to show: the section is optional and the rest of the page still works.
      }
    },
    [fresh],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, version]);

  async function send(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const parsed = submitFeedbackSchema.safeParse({ rating, ...aspects, kind, message: text });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Give a rating or write a few words');
      return;
    }
    setBusy(true);
    try {
      const after = await sendJson<GuestAfterServiceDto>('POST', '/guest/feedback', parsed.data);
      fresh.changed();
      setData(after);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const section = data?.section;
  if (!section) return null;
  const links = [
    ...(section.googleReviewUrl
      ? [{ label: 'Review us on Google', url: section.googleReviewUrl }]
      : []),
    ...(section.instagramUrl
      ? [{ label: 'Follow us on Instagram', url: section.instagramUrl }]
      : []),
    ...section.links,
  ];
  return (
    <section className="after-service" aria-labelledby="after-service-title">
      <h2 id="after-service-title">Thank you for dining with us</h2>
      {links.length > 0 ? (
        <ul className="after-service__links">
          {links.map((l) => (
            <li key={`${l.label}-${l.url}`}>
              <a className="button" href={l.url} target="_blank" rel="noopener noreferrer">
                {l.label}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {data.feedbackGiven ? (
        <p role="status">Thanks for your feedback!</p>
      ) : (
        <form onSubmit={(e) => void send(e)} noValidate>
          <StarRow label="How was everything?" value={rating} busy={busy} onChange={setRating} />
          {rating !== null
            ? FEEDBACK_ASPECTS.map((a) => (
                <StarRow
                  key={a}
                  label={`${FEEDBACK_ASPECT_LABELS[a]} (optional)`}
                  value={aspects[a]}
                  busy={busy}
                  onChange={(n) => setAspects({ ...aspects, [a]: n })}
                />
              ))
            : null}
          <fieldset className="after-service__kind" disabled={busy}>
            <legend>Is it a… (optional)</legend>
            {FEEDBACK_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                className={
                  kind === k ? 'button button--small button--primary' : 'button button--small'
                }
                aria-pressed={kind === k}
                onClick={() => setKind(kind === k ? null : k)}
              >
                {FEEDBACK_KIND_LABELS[k]}
              </button>
            ))}
          </fieldset>
          <label className="after-service__message">
            Anything to tell us? (optional)
            <textarea
              rows={3}
              maxLength={FEEDBACK_MESSAGE_MAX}
              value={text}
              disabled={busy}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          {error ? <p role="alert">{error}</p> : null}
          <button type="submit" className="button button--primary" disabled={busy}>
            {busy ? 'Sending…' : 'Send feedback'}
          </button>
        </form>
      )}
    </section>
  );
}

/** One to five stars; tapping the chosen one again clears it. */
function StarRow({
  label,
  value,
  busy,
  onChange,
}: {
  label: string;
  value: number | null;
  busy: boolean;
  onChange: (n: number | null) => void;
}) {
  return (
    <fieldset className="after-service__rating" disabled={busy}>
      <legend>{label}</legend>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          className={value !== null && n <= value ? 'star star--on' : 'star'}
          aria-pressed={value === n}
          aria-label={`${n} out of 5`}
          onClick={() => onChange(value === n ? null : n)}
        >
          ★
        </button>
      ))}
    </fieldset>
  );
}
