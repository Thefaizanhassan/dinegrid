import {
  OTP_CODE_LENGTH,
  type GuestSessionDto,
  type GuestStateDto,
  type OtpChallengeDto,
} from '@dinegrid/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { GuestApiError, sendJson } from './api';
import { secondsUntil } from './table';

/**
 * Optional phone verification (Task 2.8), shown only when the restaurant can send codes.
 * The server sends the code by SMS; in local development (no SMS) it hands the code back
 * and this panel shows it. The number is never shown again in full: the server answers
 * with a masked form.
 */
export function PhonePanel({
  session,
  onState,
}: {
  session: GuestSessionDto;
  onState: (state: GuestStateDto) => void;
}) {
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<OtpChallengeDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Tick once a second while waiting to offer a new code.
  const wait = challenge ? secondsUntil(challenge.resendAfter, now) : 0;
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(timer);
  }, [wait, now]);

  async function run<T>(task: () => Promise<T>, done: (value: T) => void) {
    setBusy(true);
    setError(null);
    try {
      done(await task());
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  const askCode = (e?: FormEvent) => {
    e?.preventDefault();
    void run(
      () => sendJson<OtpChallengeDto>('POST', '/guest/session/phone/code', { phone }),
      (value) => {
        setChallenge(value);
        setCode('');
        setNow(Date.now());
      },
    );
  };

  const verify = (e: FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    void run(
      () =>
        sendJson<GuestStateDto>('POST', '/guest/session/phone/verify', {
          challengeId: challenge.challengeId,
          code,
        }),
      (state) => {
        reset();
        onState(state);
      },
    );
  };

  function reset() {
    setOpen(false);
    setChallenge(null);
    setPhone('');
    setCode('');
    setError(null);
  }

  if (session.phone) {
    return (
      <div className="phone" role="group" aria-label="Your phone number">
        <p>
          Phone verified: <strong>{session.phone}</strong>
        </p>
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() =>
            void run(() => sendJson<GuestStateDto>('DELETE', '/guest/session/phone'), onState)
          }
        >
          Remove number
        </button>
        {error ? <p role="alert">{error}</p> : null}
      </div>
    );
  }

  if (!open) {
    return (
      <div className="phone">
        <button type="button" className="button" onClick={() => setOpen(true)}>
          Verify your phone number
        </button>
      </div>
    );
  }

  return (
    <div className="phone" role="group" aria-labelledby="phone-title">
      <h3 id="phone-title">
        Verify your phone number <span className="seat__optional">(optional)</span>
      </h3>
      {challenge === null ? (
        <form className="seat__form" onSubmit={askCode}>
          <label>
            Mobile number
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              inputMode="tel"
              autoComplete="tel-national"
              placeholder="98765 43210"
              maxLength={20}
              required
              autoFocus
            />
          </label>
          <div className="seat__actions">
            <button type="submit" className="button button--primary" disabled={busy}>
              {busy ? 'Sending…' : 'Send code'}
            </button>
            <button type="button" className="button" onClick={reset}>
              Not now
            </button>
          </div>
        </form>
      ) : (
        <form className="seat__form" onSubmit={verify}>
          <p>
            We sent a {OTP_CODE_LENGTH}-digit code to {challenge.phoneMasked}.
          </p>
          {challenge.devCode ? (
            <p className="phone__dev" role="note">
              Development: no SMS is sent. The code is <strong>{challenge.devCode}</strong>.
            </p>
          ) : null}
          <label>
            Code
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={OTP_CODE_LENGTH}
              required
              autoFocus
            />
          </label>
          <div className="seat__actions">
            <button type="submit" className="button button--primary" disabled={busy}>
              {busy ? 'Checking…' : 'Verify'}
            </button>
            <button
              type="button"
              className="button"
              disabled={busy || wait > 0}
              onClick={() => askCode()}
            >
              {wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}
            </button>
            <button
              type="button"
              className="button"
              onClick={() => {
                setChallenge(null);
                setCode('');
                setError(null);
              }}
            >
              Use another number
            </button>
          </div>
        </form>
      )}
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}

function message(error: unknown): string {
  if (error instanceof GuestApiError && error.fields[0]) return error.fields[0].message;
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}
