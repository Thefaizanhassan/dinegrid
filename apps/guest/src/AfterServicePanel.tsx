import {
  FEEDBACK_MESSAGE_MAX,
  submitFeedbackSchema,
  type GuestAfterServiceDto,
} from '@dinegrid/shared';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { getJson, sendJson } from './api';

/**
 * After service (D-228): once the table's bill is issued, and only if the restaurant turned
 * the section on, its review links and a short feedback form (once per guest per sitting).
 * `version` changes when a live update says something at the table changed.
 */
export function AfterServicePanel({ version }: { version: number }) {
  const [data, setData] = useState<GuestAfterServiceDto | null>(null);
  const [rating, setRating] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setData(await getJson<GuestAfterServiceDto>('/guest/after-service', signal));
    } catch {
      // Nothing to show: the section is optional and the rest of the page still works.
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, version]);

  async function send(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const parsed = submitFeedbackSchema.safeParse({ rating, message: text });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Give a rating or write a few words');
      return;
    }
    setBusy(true);
    try {
      setData(await sendJson<GuestAfterServiceDto>('POST', '/guest/feedback', parsed.data));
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
          <fieldset className="after-service__rating" disabled={busy}>
            <legend>How was everything?</legend>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                className={rating !== null && n <= rating ? 'star star--on' : 'star'}
                aria-pressed={rating === n}
                aria-label={`${n} out of 5`}
                onClick={() => setRating(rating === n ? null : n)}
              >
                ★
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
