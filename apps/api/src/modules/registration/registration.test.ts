import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { TRIAL_DAYS, type PlanDto } from '@dinegrid/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '../../db/client';
import { authSessions, memberships, subscriptionPlans, tenants, users } from '../../db/schema';
import { AppError } from '../../lib/errors';
import { SITEVERIFY_URL } from '../../lib/turnstile';
import { testClient } from '../../../test/helpers/http';
import { markEmailVerified } from '../../../test/helpers/users';
import { verifyPassword } from '../auth/password';
import { registerRestaurant, REGISTRATION_IP_RULE } from './service';

const db = createDb(env.DB);
let seq = 0;

/** A valid sign-up body with a unique slug and email. */
function signup(overrides: Record<string, unknown> = {}) {
  seq++;
  return {
    restaurantName: 'Spice Garden',
    slug: `spice-garden-${seq}`,
    ownerName: 'Asha Rao',
    email: `owner${seq}@spicegarden.in`,
    password: 'a long enough password',
    phone: '+919876543210',
    ...overrides,
  };
}

async function tenantBySlug(slug: string) {
  return db.select().from(tenants).where(eq(tenants.slug, slug)).get();
}

async function userByEmail(email: string) {
  return db.select().from(users).where(eq(users.email, email)).get();
}

/** Production settings: Turnstile enforced with a (fake) configured secret. */
const PRODUCTION = { APP_ENV: 'production', TURNSTILE_SECRET_KEY: 'test-secret' };

function mockSiteverify(answer: () => Response | Promise<Response>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answer());
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/v1/registration', () => {
  it('creates the restaurant, owner, owner membership and a signed-in session', async () => {
    const client = testClient();
    const body = signup({ email: ' Owner.Case@SpiceGarden.IN ', phone: '+919876543210' });
    const res = await client.post('/api/v1/registration', body);

    expect(res.status).toBe(201);
    expect(res.body?.data).toMatchObject({
      tenant: { slug: body.slug, name: 'Spice Garden', status: 'active' },
      user: { email: 'owner.case@spicegarden.in', displayName: 'Asha Rao', platformRole: null },
      membership: { role: 'owner' },
    });
    expect(res.setCookie).toMatch(/^__Host-dg_session=.+; .*HttpOnly/);

    const tenant = await tenantBySlug(body.slug);
    const user = await userByEmail('owner.case@spicegarden.in');
    expect(tenant).toMatchObject({ id: res.body?.data.tenant.id, currency: 'INR' });
    expect(user).toMatchObject({
      phoneE164: '+919876543210',
      status: 'active',
      platformRole: null,
    });
    expect(user?.passwordHash).not.toContain(body.password);
    expect((await verifyPassword(body.password, user?.passwordHash ?? '')).valid).toBe(true);

    const membership = await db
      .select()
      .from(memberships)
      .where(eq(memberships.userId, user?.id ?? ''))
      .all();
    expect(membership).toEqual([
      expect.objectContaining({
        tenantId: tenant?.id,
        role: 'owner',
        allBranches: true,
        status: 'active',
      }),
    ]);

    // The session cookie works and its active tenant is the new restaurant.
    const me = await client.get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body?.data.user.id).toBe(user?.id);
    const sessions = await db
      .select()
      .from(authSessions)
      .where(eq(authSessions.userId, user?.id ?? ''))
      .all();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.activeTenantId).toBe(tenant?.id);
  });

  it('lets the owner sign in afterwards with the chosen password', async () => {
    const body = signup();
    expect((await testClient().post('/api/v1/registration', body)).status).toBe(201);
    const login = await testClient().post('/api/v1/auth/login', {
      email: body.email,
      password: body.password,
    });
    expect(login.status).toBe(200);
  });

  it('starts the restaurant as pending when approval is required', async () => {
    const client = testClient({ env: { REGISTRATION_REQUIRES_APPROVAL: 'true' } });
    const body = signup();
    const res = await client.post('/api/v1/registration', body);
    expect(res.status).toBe(201);
    expect(res.body?.data.tenant.status).toBe('pending');
    expect((await tenantBySlug(body.slug))?.status).toBe('pending');
  });

  it('rejects a taken slug with 409 and creates nothing', async () => {
    const first = signup();
    await testClient().post('/api/v1/registration', first);
    const second = signup({ slug: first.slug.toUpperCase() });
    const res = await testClient().post('/api/v1/registration', second);

    expect(res.status).toBe(409);
    expect(res.body?.error).toMatchObject({
      code: 'CONFLICT',
      details: { fields: [{ path: 'slug', message: 'This address is already taken' }] },
    });
    expect(await userByEmail(second.email)).toBeUndefined();
  });

  it('rejects an email that already has an account, whatever its case', async () => {
    const first = signup();
    await testClient().post('/api/v1/registration', first);
    const second = signup({ email: first.email.toUpperCase() });
    const res = await testClient().post('/api/v1/registration', second);

    expect(res.status).toBe(409);
    expect(res.body?.error.details.fields).toEqual([
      { path: 'email', message: 'An account with this email already exists' },
    ]);
    expect(await tenantBySlug(second.slug)).toBeUndefined();
  });

  it('reports a taken slug and a taken email together', async () => {
    const first = signup();
    await testClient().post('/api/v1/registration', first);
    const res = await testClient().post(
      '/api/v1/registration',
      signup({ slug: first.slug, email: first.email }),
    );
    expect(res.status).toBe(409);
    expect(res.body?.error.details.fields.map((f: { path: string }) => f.path)).toEqual([
      'slug',
      'email',
    ]);
  });

  it('returns 422 with field issues for invalid input', async () => {
    const res = await testClient().post(
      '/api/v1/registration',
      signup({ slug: 'Bad Slug!', email: 'nope', password: 'short', ownerName: ' ' }),
    );
    expect(res.status).toBe(422);
    expect(res.body?.error.details.fields.map((f: { path: string }) => f.path).sort()).toEqual([
      'email',
      'ownerName',
      'password',
      'slug',
    ]);
  });

  it("requires the owner's mobile number and stores it as E.164", async () => {
    for (const phone of [undefined, '', '12345']) {
      const res = await testClient().post('/api/v1/registration', signup({ phone }));
      expect(res.status).toBe(422);
      expect(res.body?.error.details.fields.map((f: { path: string }) => f.path)).toEqual([
        'phone',
      ]);
    }
    const body = signup({ phone: '98765 43210' });
    const client = testClient();
    const res = await client.post('/api/v1/registration', body);
    expect(res.status).toBe(201);
    expect(res.body?.data.user.phoneE164).toBe('+919876543210');
    const me = await client.get('/api/v1/auth/me');
    expect(me.body?.data.user.phoneE164).toBe('+919876543210');
  });

  it('refuses reserved slugs and unknown fields', async () => {
    const reserved = await testClient().post('/api/v1/registration', signup({ slug: 'admin' }));
    expect(reserved.status).toBe(422);
    expect(reserved.body?.error.details.fields).toEqual([
      { path: 'slug', message: 'This address is reserved' },
    ]);

    // A browser cannot choose its tenant id, status or role.
    for (const extra of [{ tenantId: 'x' }, { status: 'active' }, { role: 'super_admin' }]) {
      const res = await testClient().post('/api/v1/registration', signup(extra));
      expect(res.status).toBe(422);
    }
  });

  it('limits sign-up attempts per IP address', async () => {
    const client = testClient({ ip: '203.0.113.50' });
    for (let i = 0; i < REGISTRATION_IP_RULE.limit; i++) {
      // Invalid bodies are cheap, and they still count.
      expect((await client.post('/api/v1/registration', {})).status).toBe(422);
    }
    const blocked = await client.post('/api/v1/registration', signup());
    expect(blocked.status).toBe(429);
    expect(Number(blocked.res.headers.get('retry-after'))).toBeGreaterThan(0);
    // Another address is unaffected.
    expect((await testClient().post('/api/v1/registration', signup())).status).toBe(201);
  });
});

describe('registration with a chosen plan', () => {
  async function publicPlans(): Promise<PlanDto[]> {
    const res = await testClient().get('/api/v1/plans');
    expect(res.status).toBe(200);
    return res.body?.data.plans;
  }

  it('starts a trial of whichever public plan was chosen, exactly as the price list shows it', async () => {
    const plans = await publicPlans();
    expect(plans.map((p) => p.code)).toEqual(['starter', 'professional', 'enterprise']);
    for (const plan of plans) {
      const client = testClient();
      const before = Date.now();
      const body = signup({ planCode: plan.code });
      const res = await client.post('/api/v1/registration', body);
      expect(res.status).toBe(201);
      await markEmailVerified(body.email as string);
      const view = await client.get('/api/v1/tenant/subscription');
      expect(view.status).toBe(200);
      const sub = view.body?.data.subscription;
      // The account's plan is the one on the price list: same prices, limits and features.
      expect(sub.plan).toEqual(plan);
      expect(sub).toMatchObject({ storedStatus: 'trialing', billingPeriod: null });
      expect(sub.trialEndsAt).toBeGreaterThanOrEqual(before + TRIAL_DAYS * 86_400_000 - 60_000);
    }
  });

  it('uses the default plan when none is sent', async () => {
    const client = testClient();
    const body = signup();
    expect((await client.post('/api/v1/registration', body)).status).toBe(201);
    await markEmailVerified(body.email as string);
    const view = await client.get('/api/v1/tenant/subscription');
    expect(view.body?.data.subscription.plan.code).toBe('starter');
  });

  it('refuses an unknown plan and a plan taken off the price list, creating nothing', async () => {
    const unknown = signup({ planCode: 'gold' });
    const res = await testClient().post('/api/v1/registration', unknown);
    expect(res.status).toBe(422);
    expect(res.body?.error.details.fields.map((f: { path: string }) => f.path)).toEqual([
      'planCode',
    ]);
    expect(await tenantBySlug(unknown.slug)).toBeUndefined();

    await db
      .update(subscriptionPlans)
      .set({ isPublic: false })
      .where(eq(subscriptionPlans.code, 'enterprise'));
    try {
      expect((await publicPlans()).map((p) => p.code)).toEqual(['starter', 'professional']);
      const hidden = signup({ planCode: 'enterprise' });
      const refused = await testClient().post('/api/v1/registration', hidden);
      expect(refused.status).toBe(422);
      expect(refused.body?.error.details.fields).toEqual([
        { path: 'planCode', message: 'This plan is not available' },
      ]);
      expect(await tenantBySlug(hidden.slug)).toBeUndefined();
      expect(await userByEmail(hidden.email)).toBeUndefined();
    } finally {
      await db
        .update(subscriptionPlans)
        .set({ isPublic: true })
        .where(eq(subscriptionPlans.code, 'enterprise'));
    }
  });
});

describe('registration atomicity', () => {
  const meta = { ip: null, userAgent: null };

  it('writes nothing when any row in the batch is rejected', async () => {
    // Bypasses the request schema to make the user row fail its CHECK after the tenant row.
    const input = { ...signup(), ownerName: '   ' };
    await expect(
      registerRestaurant(
        db,
        input,
        { requiresApproval: false, meta, requestId: null, linkBase: 'http://dinegrid.test' },
        Date.now(),
      ),
    ).rejects.toThrow();
    expect(await tenantBySlug(input.slug)).toBeUndefined();
    expect(await userByEmail(input.email)).toBeUndefined();
  });

  it('lets only one of two simultaneous sign-ups for the same slug succeed', async () => {
    const a = signup();
    const b = signup({ slug: a.slug });
    const results = await Promise.allSettled([
      registerRestaurant(
        db,
        a,
        { requiresApproval: false, meta, requestId: null, linkBase: 'http://dinegrid.test' },
        Date.now(),
      ),
      registerRestaurant(
        db,
        b,
        { requiresApproval: false, meta, requestId: null, linkBase: 'http://dinegrid.test' },
        Date.now(),
      ),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected');
    expect(rejected?.reason).toBeInstanceOf(AppError);
    expect((rejected?.reason as AppError).code).toBe('CONFLICT');
    expect((rejected?.reason as AppError).details?.fields).toEqual([
      { path: 'slug', message: 'This address is already taken' },
    ]);
    // The loser left no user behind.
    const emails = [a.email, b.email];
    const created = await Promise.all(emails.map(userByEmail));
    expect(created.filter(Boolean)).toHaveLength(1);
  });
});

describe('registration with Turnstile enforced', () => {
  it('refuses sign-up (503) when the secret is not configured outside local/test', async () => {
    const body = signup();
    const res = await testClient({ env: { APP_ENV: 'production' } }).post(
      '/api/v1/registration',
      body,
    );
    expect(res.status).toBe(503);
    expect(await tenantBySlug(body.slug)).toBeUndefined();
  });

  it('requires a token', async () => {
    const res = await testClient({ env: PRODUCTION }).post('/api/v1/registration', signup());
    expect(res.status).toBe(422);
    expect(res.body?.error.details.fields).toEqual([
      { path: 'turnstileToken', message: 'Complete the verification challenge' },
    ]);
  });

  it('verifies the token with Siteverify and registers on success', async () => {
    const siteverify = mockSiteverify(() =>
      Response.json({ success: true, hostname: 'dinegrid.test', 'error-codes': [] }),
    );
    const body = signup({ turnstileToken: 'valid-token' });
    const res = await testClient({ env: PRODUCTION, ip: '198.51.100.7' }).post(
      '/api/v1/registration',
      body,
    );

    expect(res.status).toBe(201);
    expect(siteverify).toHaveBeenCalledTimes(1);
    const [url, init] = siteverify.mock.calls[0] ?? [];
    expect(url).toBe(SITEVERIFY_URL);
    expect(JSON.parse(String(init?.body))).toEqual({
      secret: 'test-secret',
      response: 'valid-token',
      remoteip: '198.51.100.7',
    });
  });

  it('refuses a rejected token with 403 and creates nothing', async () => {
    mockSiteverify(() =>
      Response.json({ success: false, 'error-codes': ['timeout-or-duplicate'] }),
    );
    const body = signup({ turnstileToken: 'spent-token' });
    const res = await testClient({ env: PRODUCTION }).post('/api/v1/registration', body);

    expect(res.status).toBe(403);
    expect(res.body?.error).toMatchObject({
      code: 'FORBIDDEN',
      details: { reason: 'turnstile_failed' },
    });
    expect(await tenantBySlug(body.slug)).toBeUndefined();
  });

  it.each([
    ['network failure', () => Promise.reject(new TypeError('network down'))],
    ['HTTP 500', () => new Response('oops', { status: 500 })],
    ['a non-JSON answer', () => new Response('<html>')],
  ])('fails closed (503) on %s', async (_name, answer) => {
    mockSiteverify(answer);
    const body = signup({ turnstileToken: 'any-token' });
    const res = await testClient({ env: PRODUCTION }).post('/api/v1/registration', body);
    expect(res.status).toBe(503);
    expect(await tenantBySlug(body.slug)).toBeUndefined();
  });
});

describe('GET /api/v1/registration/slug-availability', () => {
  it('reports available, taken, reserved and invalid slugs', async () => {
    const client = testClient();
    const taken = signup();
    await client.post('/api/v1/registration', taken);

    const check = async (slug: string) =>
      (await client.get(`/api/v1/registration/slug-availability?slug=${encodeURIComponent(slug)}`))
        .body?.data;

    expect(await check('Brand-New-Place')).toEqual({ slug: 'brand-new-place', available: true });
    expect(await check(taken.slug)).toMatchObject({ available: false, reason: 'taken' });
    expect(await check('admin')).toMatchObject({ available: false, reason: 'reserved' });
    expect(await check('no--good')).toMatchObject({ available: false, reason: 'invalid' });
  });

  it('requires the slug parameter', async () => {
    const res = await testClient().get('/api/v1/registration/slug-availability');
    expect(res.status).toBe(422);
  });
});
