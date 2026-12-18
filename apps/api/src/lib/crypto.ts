/** Small Web Crypto helpers. Everything here is available in Workers and browsers alike. */

const encoder = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function base64UrlDecode(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new TypeError('invalid base64url');
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/') + padding);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

/** URL-safe random secret. 32 bytes = 256 bits, the default for session and invite tokens. */
export function randomToken(bytes = 32): string {
  return base64UrlEncode(randomBytes(bytes));
}

export async function sha256Hex(value: string): Promise<string> {
  return sha256HexBytes(encoder.encode(value));
}

export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time comparison of two byte arrays (different lengths compare unequal). */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  return crypto.subtle.timingSafeEqual(a, b);
}

/** HMAC-SHA256 of `message` with `key`, as lower-case hex (Razorpay signatures, D-195). */
export async function hmacSha256Hex(key: string, message: string | Uint8Array): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const data = typeof message === 'string' ? encoder.encode(message) : message;
  const mac = await crypto.subtle.sign('HMAC', cryptoKey, data);
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** True when `signature` is the hex HMAC-SHA256 of `message`, compared in constant time. */
export async function hmacSha256Matches(
  key: string,
  message: string | Uint8Array,
  signature: string,
): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/.test(signature)) return false;
  const expected = await hmacSha256Hex(key, message);
  return timingSafeEqual(encoder.encode(expected), encoder.encode(signature));
}
