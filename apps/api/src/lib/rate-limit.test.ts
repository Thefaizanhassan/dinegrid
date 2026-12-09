import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { AppError } from './errors';
import { enforce, hit, peek, reset } from './rate-limit';

const RULE = { limit: 3, windowMs: 60_000 };
const T0 = 1_800_000_000_000; // a window boundary (divisible by 60_000)

describe('D1 rate limiter', () => {
  it('counts hits within a window and reports time to reset', async () => {
    expect(await hit(env.DB, 'k1', RULE, T0)).toEqual({ count: 1, retryAfterMs: 60_000 });
    expect(await hit(env.DB, 'k1', RULE, T0 + 1_000)).toEqual({ count: 2, retryAfterMs: 59_000 });
    expect(await peek(env.DB, 'k1', RULE, T0 + 2_000)).toEqual({ count: 2, retryAfterMs: 58_000 });
  });

  it('starts over in the next window', async () => {
    await hit(env.DB, 'k2', RULE, T0);
    await hit(env.DB, 'k2', RULE, T0);
    expect((await hit(env.DB, 'k2', RULE, T0 + 60_000)).count).toBe(1);
    expect((await peek(env.DB, 'k2', RULE, T0 + 120_000)).count).toBe(0);
  });

  it('keeps keys independent and can reset one', async () => {
    await hit(env.DB, 'k3', RULE, T0);
    await hit(env.DB, 'k4', RULE, T0);
    await reset(env.DB, 'k3');
    expect((await peek(env.DB, 'k3', RULE, T0)).count).toBe(0);
    expect((await peek(env.DB, 'k4', RULE, T0)).count).toBe(1);
  });

  it('enforce allows up to the limit, then throws 429 with Retry-After', async () => {
    for (let i = 0; i < 3; i++) await enforce(env.DB, 'k5', RULE, T0 + 30_000);
    const error = await enforce(env.DB, 'k5', RULE, T0 + 30_000).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'RATE_LIMITED', headers: { 'Retry-After': '30' } });
  });

  it('counts concurrent hits exactly (single atomic statement)', async () => {
    const counts = await Promise.all(
      Array.from({ length: 20 }, () => hit(env.DB, 'k6', RULE, T0).then((s) => s.count)),
    );
    expect(counts.sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
});
