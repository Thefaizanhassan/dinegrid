import { base64UrlDecode, base64UrlEncode, randomBytes, timingSafeEqual } from '../../lib/crypto';

/**
 * Password hashing with PBKDF2-HMAC-SHA256 (Web Crypto, native in Workers).
 *
 * Stored format (self-describing, so parameters can be raised later):
 *   pbkdf2_sha256 $ <iterations> $ <salt base64url> $ <hash base64url>   (no spaces)
 *
 * Iterations: 100,000. OWASP currently suggests 600,000 for PBKDF2-SHA256, but deployed
 * Workers may cap PBKDF2 at 100,000 (the local runtime does not, so it cannot confirm this).
 * Brute force is limited by per-IP and per-account login throttling. A stored hash with
 * fewer iterations than CURRENT_ITERATIONS is upgraded at the next successful login.
 */

export const CURRENT_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;
const PREFIX = 'pbkdf2_sha256';
const SEPARATOR = '$';

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    key,
    HASH_BITS,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(
  password: string,
  iterations = CURRENT_ITERATIONS,
): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await derive(password, salt, iterations);
  return [PREFIX, String(iterations), base64UrlEncode(salt), base64UrlEncode(hash)].join(SEPARATOR);
}

export type VerifyResult = { valid: boolean; needsRehash: boolean };

const INVALID: VerifyResult = { valid: false, needsRehash: false };

export async function verifyPassword(password: string, stored: string): Promise<VerifyResult> {
  const [prefix, iterationText, saltText, hashText, ...rest] = stored.split(SEPARATOR);
  const iterations = Number(iterationText);
  if (
    prefix !== PREFIX ||
    rest.length > 0 ||
    saltText === undefined ||
    hashText === undefined ||
    !Number.isSafeInteger(iterations) ||
    iterations < 1
  ) {
    return INVALID;
  }
  let salt: Uint8Array;
  let expected: Uint8Array;
  try {
    salt = base64UrlDecode(saltText);
    expected = base64UrlDecode(hashText);
  } catch {
    return INVALID;
  }
  const actual = await derive(password, salt, iterations);
  const valid = timingSafeEqual(actual, expected);
  return { valid, needsRehash: valid && iterations < CURRENT_ITERATIONS };
}

let dummyHash: Promise<string> | undefined;

/**
 * Spends the same time as a real verification. Called when the account does not exist (or
 * has no password), so response timing does not reveal which emails are registered.
 */
export async function verifyAgainstDummy(password: string): Promise<void> {
  dummyHash ??= hashPassword('dummy password that never matches');
  await verifyPassword(password, await dummyHash);
}
