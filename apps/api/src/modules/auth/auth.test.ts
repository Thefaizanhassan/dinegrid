import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { manualClock } from '../../../test/helpers/clock';
import { testClient } from '../../../test/helpers/http';
import { createUser, TEST_PASSWORD } from '../../../test/helpers/users';
import { createDb } from '../../db/client';
import { authSessions, users } from '../../db/schema';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '../../lib/time';
import { SESSION_COOKIE } from './cookie';

const T0 = Date.UTC(2026, 11, 9, 9, 0, 0);
const db = createDb(env.DB);

describe('POST /api/v1/auth/login', () => {
  it('signs in, sets a hardened session cookie and stores only the token hash', async () => {
    const user = await createUser({ email: 'login-ok@example.com', displayName: 'Asha Rao' });
    const client = testClient();

    const { status, body, setCookie } = await client.post('/api/v1/auth/login', {
      email: '  Login-OK@Example.com ',
      password: TEST_PASSWORD,
    });

    expect(status).toBe(200);
    expect(body).toEqual({
      ok: true,
      data: {
        user: {
          id: user.id,
          email: 'login-ok@example.com',
          displayName: 'Asha Rao',
          phoneE164: null,
          platformRole: null,
          emailVerified: true,
          mustVerifyEmail: false,
        },
      },
    });
    expect(setCookie).toContain(`${SESSION_COOKIE}=`);
    for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000']) {
      expect(setCookie).toContain(attribute);
    }
    expect(setCookie).not.toMatch(/Domain=/i);

    const token = client.cookie!.split('=')[1]!;
    const stored = await db
      .select()
      .from(authSessions)
      .where(eq(authSessions.userId, user.id))
      .all();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored[0]!.tokenHash).not.toContain(token);
  });

  it('answers the same 401 for an unknown email, a wrong password and a user without a password', async () => {
    await createUser({ email: 'wrong-pw@example.com' });
    await createUser({ email: 'no-pw@example.com', password: 'unused' }).then(() =>
      db.update(users).set({ passwordHash: null }).where(eq(users.email, 'no-pw@example.com')),
    );
    const client = testClient();

    for (const email of ['nobody@example.com', 'wrong-pw@example.com', 'no-pw@example.com']) {
      const { status, body } = await client.post('/api/v1/auth/login', {
        email,
        password: 'not the password',
      });
      expect(status).toBe(401);
      expect(body?.error).toMatchObject({
        code: 'UNAUTHENTICATED',
        message: 'Invalid email or password',
      });
    }
    expect(client.cookie).toBeUndefined();
  });

  it('tells a disabled user so only after the correct password', async () => {
    await createUser({ email: 'disabled@example.com', status: 'disabled' });
    const client = testClient();

    const wrong = await client.post('/api/v1/auth/login', {
      email: 'disabled@example.com',
      password: 'nope',
    });
    expect(wrong.status).toBe(401);

    const right = await client.post('/api/v1/auth/login', {
      email: 'disabled@example.com',
      password: TEST_PASSWORD,
    });
    expect(right.status).toBe(403);
    expect(right.body?.error.message).toBe('This account has been disabled');
    expect(client.cookie).toBeUndefined();
  });

  it('validates input with field-level errors', async () => {
    const { status, body } = await testClient().post('/api/v1/auth/login', {
      email: 'not-an-email',
    });
    expect(status).toBe(422);
    expect(body?.error.details.fields).toEqual([
      { path: 'email', message: 'Enter a valid email address' },
      { path: 'password', message: expect.any(String) },
    ]);
  });

  it('rejects non-JSON and malformed bodies', async () => {
    const client = testClient();
    const form = await client.request('POST', '/api/v1/auth/login', undefined, {
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(form.status).toBe(400);

    const app = (await import('../../app')).createApp();
    const res = await app.request(
      'http://dinegrid.test/api/v1/auth/login',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":' },
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: { message: 'Request body is not valid JSON' },
    });
  });

  it('locks an account for 15 minutes after 5 failed attempts, even with the right password', async () => {
    await createUser({ email: 'locked@example.com' });
    const clock = manualClock(T0);

    // Different IPs: the lock is per account, not per address.
    for (let i = 0; i < 5; i++) {
      const res = await testClient({ clock }).post('/api/v1/auth/login', {
        email: 'locked@example.com',
        password: `guess ${i}`,
      });
      expect(res.status).toBe(401);
    }

    const blocked = await testClient({ clock }).post('/api/v1/auth/login', {
      email: 'locked@example.com',
      password: TEST_PASSWORD,
    });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.res.headers.get('retry-after'))).toBeGreaterThan(0);

    clock.advance(15 * MINUTE_MS);
    const later = await testClient({ clock }).post('/api/v1/auth/login', {
      email: 'locked@example.com',
      password: TEST_PASSWORD,
    });
    expect(later.status).toBe(200);
  });

  it('clears the failure count after a successful sign-in', async () => {
    await createUser({ email: 'reset-count@example.com' });
    const clock = manualClock(T0 + HOUR_MS);
    const attempt = (password: string) =>
      testClient({ clock }).post('/api/v1/auth/login', {
        email: 'reset-count@example.com',
        password,
      });

    for (let i = 0; i < 4; i++) expect((await attempt('wrong')).status).toBe(401);
    expect((await attempt(TEST_PASSWORD)).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await attempt('wrong')).status).toBe(401);
    expect((await attempt(TEST_PASSWORD)).status).toBe(200);
  });

  it('limits attempts per IP address', async () => {
    const clock = manualClock(T0 + 2 * HOUR_MS);
    const client = testClient({ clock, ip: '203.0.113.50' });
    for (let i = 0; i < 30; i++) {
      const res = await client.post('/api/v1/auth/login', {
        email: `ip-${i}@example.com`,
        password: 'x',
      });
      expect(res.status).toBe(401);
    }
    const res = await client.post('/api/v1/auth/login', {
      email: 'ip-31@example.com',
      password: 'x',
    });
    expect(res.status).toBe(429);
  });

  it('upgrades a hash made with fewer iterations', async () => {
    const user = await createUser({ email: 'rehash@example.com', iterations: 1_000 });
    expect(
      (
        await testClient().post('/api/v1/auth/login', {
          email: user.email,
          password: TEST_PASSWORD,
        })
      ).status,
    ).toBe(200);
    const stored = await db.select().from(users).where(eq(users.id, user.id)).get();
    expect(stored?.passwordHash).toMatch(/^pbkdf2_sha256\$100000\$/);
  });
});

describe('sessions', () => {
  async function signedIn(email: string, clock = manualClock(T0)) {
    await createUser({ email });
    const client = testClient({ clock });
    expect(
      (await client.post('/api/v1/auth/login', { email, password: TEST_PASSWORD })).status,
    ).toBe(200);
    return { client, clock };
  }

  it('GET /me returns the user for a valid session and 401 without one', async () => {
    const { client } = await signedIn('me@example.com');
    const me = await client.get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body?.data.user.email).toBe('me@example.com');
    expect(me.res.headers.get('cache-control')).toBe('no-store');

    const anonymous = await testClient().get('/api/v1/auth/me');
    expect(anonymous.status).toBe(401);
  });

  it('rejects a forged token and clears the cookie', async () => {
    const client = testClient();
    client.cookie = `${SESSION_COOKIE}=${'A'.repeat(43)}`;
    const res = await client.get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.setCookie).toContain('Max-Age=0');
  });

  it('logout revokes the session server-side', async () => {
    const { client } = await signedIn('logout@example.com');
    const savedCookie = client.cookie;

    const out = await client.post('/api/v1/auth/logout');
    expect(out.status).toBe(200);
    expect(out.setCookie).toContain('Max-Age=0');

    // Replaying the old cookie must not work.
    client.cookie = savedCookie;
    expect((await client.get('/api/v1/auth/me')).status).toBe(401);
  });

  it('expires after 24 hours idle', async () => {
    const { client, clock } = await signedIn('idle@example.com');
    clock.advance(24 * HOUR_MS);
    expect((await client.get('/api/v1/auth/me')).status).toBe(401);
  });

  it('slides the idle expiry while in use, up to the 30-day absolute limit', async () => {
    const { client, clock } = await signedIn('sliding@example.com');
    for (let day = 0; day < 29; day++) {
      clock.advance(20 * HOUR_MS);
      expect((await client.get('/api/v1/auth/me')).status).toBe(200);
    }
    clock.set(T0 + 30 * DAY_MS);
    expect((await client.get('/api/v1/auth/me')).status).toBe(401);
  });

  it('stops working when the user is disabled', async () => {
    const { client } = await signedIn('later-disabled@example.com');
    await db
      .update(users)
      .set({ status: 'disabled' })
      .where(eq(users.email, 'later-disabled@example.com'));
    expect((await client.get('/api/v1/auth/me')).status).toBe(401);
  });
});

describe('POST /api/v1/auth/change-password', () => {
  it('requires the current password and a different, policy-compliant new one', async () => {
    await createUser({ email: 'change-bad@example.com' });
    const client = testClient();
    await client.post('/api/v1/auth/login', {
      email: 'change-bad@example.com',
      password: TEST_PASSWORD,
    });

    const wrong = await client.post('/api/v1/auth/change-password', {
      currentPassword: 'wrong',
      newPassword: 'a brand new password',
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body?.error.details.fields[0].path).toBe('currentPassword');

    const short = await client.post('/api/v1/auth/change-password', {
      currentPassword: TEST_PASSWORD,
      newPassword: 'short',
    });
    expect(short.status).toBe(422);

    const same = await client.post('/api/v1/auth/change-password', {
      currentPassword: TEST_PASSWORD,
      newPassword: TEST_PASSWORD,
    });
    expect(same.status).toBe(422);
  });

  it('changes the password, keeps this session and signs out the others', async () => {
    await createUser({ email: 'change-ok@example.com' });
    const here = testClient();
    const elsewhere = testClient();
    for (const c of [here, elsewhere]) {
      await c.post('/api/v1/auth/login', {
        email: 'change-ok@example.com',
        password: TEST_PASSWORD,
      });
    }

    const res = await here.post('/api/v1/auth/change-password', {
      currentPassword: TEST_PASSWORD,
      newPassword: 'a brand new password',
    });
    expect(res.status).toBe(200);
    expect((await here.get('/api/v1/auth/me')).status).toBe(200);
    expect((await elsewhere.get('/api/v1/auth/me')).status).toBe(401);

    const fresh = testClient();
    expect(
      (
        await fresh.post('/api/v1/auth/login', {
          email: 'change-ok@example.com',
          password: TEST_PASSWORD,
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fresh.post('/api/v1/auth/login', {
          email: 'change-ok@example.com',
          password: 'a brand new password',
        })
      ).status,
    ).toBe(200);
  });

  it('requires a session', async () => {
    const res = await testClient().post('/api/v1/auth/change-password', {
      currentPassword: 'x',
      newPassword: 'a brand new password',
    });
    expect(res.status).toBe(401);
  });
});
