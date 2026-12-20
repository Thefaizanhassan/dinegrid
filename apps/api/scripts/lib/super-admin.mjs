/* global btoa, crypto, TextEncoder -- Web platform globals, present in Node 20+ and workerd. */
// Helpers for scripts/create-super-admin.mjs. Plain JS with Web Crypto only, so the same
// code runs under Node (the script) and workerd (the parity test in src/modules/platform).

/** Must match src/modules/auth/password.ts (format and CURRENT_ITERATIONS). */
export const PASSWORD_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const HASH_BITS = 256;

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/** `pbkdf2_sha256$<iterations>$<salt>$<hash>`, the format verifyPassword() reads. */
export async function hashPassword(password, iterations = PASSWORD_ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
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
  return [
    'pbkdf2_sha256',
    String(iterations),
    base64Url(salt),
    base64Url(new Uint8Array(bits)),
  ].join('$');
}

/** RFC 9562 UUIDv7: 48-bit millisecond timestamp, version 7, variant 10, random rest. */
export function uuidV7(now = Date.now()) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let ms = now;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ms % 256;
    ms = Math.floor(ms / 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function normalizeEmail(email) {
  return String(email).trim().toLowerCase();
}

/** Returns a list of problems; empty when the input is usable. */
export function validateInput({ email, name, password, promote }) {
  const problems = [];
  const e = normalizeEmail(email ?? '');
  if (e.length < 3 || e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
    problems.push('--email must be a valid email address');
  }
  if (!promote) {
    const n = String(name ?? '').trim();
    if (n.length < 1 || n.length > 120) problems.push('--name is required (1-120 characters)');
    const p = String(password ?? '');
    if (p.length < PASSWORD_MIN_LENGTH || p.length > PASSWORD_MAX_LENGTH) {
      problems.push(
        `the password must be ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} characters`,
      );
    }
  }
  return problems;
}

/** SQL string literal: single quotes doubled. Values never come from a request. */
function literal(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

/**
 * One SQL statement. Creating fails on the unique email index if the account exists;
 * promoting changes only the platform role of an existing account (no password change).
 * The operator running the script vouches for the address, so it counts as verified (D-227).
 */
export function superAdminSql({ email, name, passwordHash, id, now, promote }) {
  const e = literal(normalizeEmail(email));
  if (promote) {
    return `UPDATE users SET platform_role = 'super_admin', email_verified_at = coalesce(email_verified_at, ${Number(now)}), updated_at = max(updated_at, ${Number(now)}) WHERE email = ${e};`;
  }
  return (
    'INSERT INTO users (id, email, phone_e164, password_hash, display_name, platform_role, status, created_at, updated_at, email_verified_at) ' +
    `VALUES (${literal(id)}, ${e}, NULL, ${literal(passwordHash)}, ${literal(String(name).trim())}, 'super_admin', 'active', ${Number(now)}, ${Number(now)}, ${Number(now)});`
  );
}

export function verifySql(email) {
  return `SELECT email, platform_role, status FROM users WHERE email = ${literal(normalizeEmail(email))};`;
}
