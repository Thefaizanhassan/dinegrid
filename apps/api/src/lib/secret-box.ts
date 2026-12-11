import { base64UrlDecode, base64UrlEncode, randomBytes } from './crypto';

/**
 * Encryption of secrets kept in the database (Task 4.5: restaurants' payment gateway
 * secrets, D-195). AES-256-GCM with a key from the `PAYMENT_CREDENTIALS_KEY` Workers secret
 * (32 random bytes, base64). Each value is bound to what it belongs to (`context`, e.g. the
 * restaurant's id) as additional data, so a stored value copied to another restaurant does
 * not decrypt. Stored as `v1.<iv>.<ciphertext>` (base64url).
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class SecretBoxUnavailable extends Error {
  constructor() {
    super('PAYMENT_CREDENTIALS_KEY is not set or is not 32 bytes of base64');
  }
}

/** The key from the secret, or null when it is missing or malformed. */
export async function secretBoxKey(secret: string | undefined): Promise<CryptoKey | null> {
  const value = (secret ?? '').trim();
  if (value === '') return null;
  let raw: Uint8Array;
  try {
    raw = base64UrlDecode(value.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''));
  } catch {
    return null;
  }
  if (raw.byteLength !== 32) return null;
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function seal(key: CryptoKey, context: string, plaintext: string): Promise<string> {
  const iv = randomBytes(12);
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(context) },
    key,
    encoder.encode(plaintext),
  );
  return `v1.${base64UrlEncode(iv)}.${base64UrlEncode(new Uint8Array(sealed))}`;
}

/** The plaintext, or null when the value is not ours (wrong key, context or tampered). */
export async function open(key: CryptoKey, context: string, value: string): Promise<string | null> {
  const [version, iv, data] = value.split('.');
  if (version !== 'v1' || !iv || !data) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64UrlDecode(iv), additionalData: encoder.encode(context) },
      key,
      base64UrlDecode(data),
    );
    return decoder.decode(plain);
  } catch {
    return null;
  }
}
