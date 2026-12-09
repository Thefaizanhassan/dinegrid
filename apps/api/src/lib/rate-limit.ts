import { errors } from './errors';

/**
 * Fixed-window rate limiting backed by D1 (the `rate_limits` table).
 *
 * D1 is used rather than the Workers Rate Limiting binding because login throttling must
 * be exact and consistent across locations (the binding is approximate and per-location),
 * and it runs identically in local development and tests. Only low-volume, sensitive
 * endpoints (login, registration, invitations) use it, so the write cost is small.
 */

export type RateLimitRule = {
  /** Maximum hits allowed in one window. */
  limit: number;
  windowMs: number;
};

export type RateLimitState = {
  count: number;
  /** Milliseconds until the current window ends. */
  retryAfterMs: number;
};

function windowStart(now: number, windowMs: number): number {
  return Math.floor(now / windowMs) * windowMs;
}

/** Counts one hit against `key` and returns the count in the current window (atomic). */
export async function hit(
  db: D1Database,
  key: string,
  rule: RateLimitRule,
  now: number,
): Promise<RateLimitState> {
  const start = windowStart(now, rule.windowMs);
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start = excluded.window_start
                      THEN rate_limits.count + 1 ELSE 1 END,
         window_start = excluded.window_start
       RETURNING count`,
    )
    .bind(key, start)
    .first<{ count: number }>();
  return { count: row?.count ?? 1, retryAfterMs: start + rule.windowMs - now };
}

/** Reads the current window's count without changing it. */
export async function peek(
  db: D1Database,
  key: string,
  rule: RateLimitRule,
  now: number,
): Promise<RateLimitState> {
  const start = windowStart(now, rule.windowMs);
  const row = await db
    .prepare('SELECT count FROM rate_limits WHERE key = ?1 AND window_start = ?2')
    .bind(key, start)
    .first<{ count: number }>();
  return { count: row?.count ?? 0, retryAfterMs: start + rule.windowMs - now };
}

export async function reset(db: D1Database, key: string): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE key = ?1').bind(key).run();
}

/** Counts a hit and throws 429 RATE_LIMITED (with Retry-After) once the limit is exceeded. */
export async function enforce(
  db: D1Database,
  key: string,
  rule: RateLimitRule,
  now: number,
): Promise<void> {
  const state = await hit(db, key, rule, now);
  if (state.count > rule.limit) throw errors.rateLimited(state.retryAfterMs / 1000);
}
