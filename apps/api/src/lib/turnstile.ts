import { AppError, errors } from './errors';
import { isDevelopment } from './config';
import { log } from './log';

/**
 * Cloudflare Turnstile server-side validation (Siteverify).
 * https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
 *
 * Fails closed: without a configured secret, or when Siteverify cannot be reached, the
 * protected action is refused. Only local development and tests may run without a secret.
 */

export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const SITEVERIFY_TIMEOUT_MS = 5000;

type SiteverifyResponse = {
  success?: boolean;
  'error-codes'?: string[];
  hostname?: string;
  action?: string;
};

/**
 * Throws unless `token` proves a human completed the Turnstile challenge.
 * - no secret configured: allowed in local/test, 503 elsewhere
 * - no token: 422 on `turnstileToken`
 * - Siteverify unreachable or malformed answer: 503
 * - token rejected (invalid, expired, reused): 403 with `details.reason = 'turnstile_failed'`
 */
export async function assertHuman(
  env: Pick<Env, 'APP_ENV' | 'TURNSTILE_SECRET_KEY'>,
  token: string | undefined,
  remoteIp: string | null,
  fields: { requestId?: string } = {},
): Promise<void> {
  const secret = env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    if (isDevelopment(env)) return;
    log('error', 'turnstile_not_configured', fields);
    throw errors.serviceUnavailable('This action is temporarily unavailable');
  }
  if (!token) {
    throw errors.validation([
      { path: 'turnstileToken', message: 'Complete the verification challenge' },
    ]);
  }

  let result: SiteverifyResponse;
  try {
    const res = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        secret,
        response: token,
        ...(remoteIp ? { remoteip: remoteIp } : {}),
      }),
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Siteverify answered HTTP ${res.status}`);
    result = await res.json();
  } catch (cause) {
    log('error', 'turnstile_unreachable', { ...fields, error: cause });
    throw errors.serviceUnavailable('Verification service unavailable, please try again', cause);
  }

  if (result.success !== true) {
    log('warn', 'turnstile_rejected', { ...fields, errorCodes: result['error-codes'] ?? [] });
    throw new AppError('FORBIDDEN', 'Verification failed, please try again', {
      details: { reason: 'turnstile_failed' },
    });
  }
}
