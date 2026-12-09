import { OTP_CODE_LENGTH } from '@dinegrid/shared';
import { isDevelopment } from './config';
import { sha256Hex, timingSafeEqual } from './crypto';
import { log } from './log';

/**
 * One-time codes and who sends them (Task 2.8).
 *
 * Senders are behind one small interface so an SMS provider (with its DLT-registered
 * template) can be added as one more implementation plus a Worker secret, without touching
 * the verification flow. None is chosen yet (see docs/checklist.md, external integrations).
 */

export type OtpMessage = {
  /** +91 and ten digits. */
  phone: string;
  code: string;
  restaurantName: string;
  expiresInMinutes: number;
};

export interface OtpSender {
  /** Stored with each code (`otp_challenges.provider`), 1–32 characters. */
  readonly name: string;
  /**
   * Delivers the code or throws. `devCode` is returned only by the development sender, so
   * the code can be shown in local development and tests, where no SMS is sent.
   */
  send(message: OtpMessage): Promise<{ devCode?: string }>;
}

/** Sends nothing; hands the code back to the caller. Local development and tests only. */
export const devOtpSender: OtpSender = {
  name: 'dev',
  send: async (message) => ({ devCode: message.code }),
};

/**
 * The sender configured by `OTP_PROVIDER`, or null when phone verification is off:
 * - empty: off (the default everywhere, including production until a provider is chosen)
 * - `dev`: the development sender, honoured only when APP_ENV is local or test
 * - anything else: off, with an error in the logs (a typo must not silently send nothing)
 */
export function otpSenderFor(env: Pick<Env, 'APP_ENV' | 'OTP_PROVIDER'>): OtpSender | null {
  const provider = String(env.OTP_PROVIDER ?? '').trim();
  if (provider === '') return null;
  if (provider === 'dev') {
    if (isDevelopment(env)) return devOtpSender;
    log('error', 'otp_dev_provider_refused', { appEnv: env.APP_ENV });
    return null;
  }
  log('error', 'otp_provider_unknown', { provider });
  return null;
}

/** A uniformly random code of `OTP_CODE_LENGTH` digits (leading zeros kept). */
export function randomOtpCode(): string {
  const max = 10 ** OTP_CODE_LENGTH;
  // Rejection sampling: the largest multiple of `max` below 2^32 keeps every code equally likely.
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    const value = buffer[0] ?? limit;
    if (value < limit) return String(value % max).padStart(OTP_CODE_LENGTH, '0');
  }
}

/** What is stored for a code: bound to its challenge, so equal codes give different hashes. */
export function otpHash(challengeId: string, code: string): Promise<string> {
  return sha256Hex(`${challengeId}:${code}`);
}

const encoder = new TextEncoder();

export async function otpMatches(challengeId: string, code: string, storedHash: string) {
  return timingSafeEqual(
    encoder.encode(await otpHash(challengeId, code)),
    encoder.encode(storedHash),
  );
}
