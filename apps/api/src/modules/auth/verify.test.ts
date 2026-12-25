import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { emailVerificationTokens, users } from '../../db/schema';
import { sha256Hex } from '../../lib/crypto';
import { MINUTE_MS } from '../../lib/time';
import { manualClock } from '../../../test/helpers/clock';
import { testClient, type TestClient } from '../../../test/helpers/http';
import { addMember, signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';

const db = createDb(env.DB);
const PASSWORD = 'a long enough password';
let seq = 0;

type Sent = { to: string; subject: string; text: string; html: string };
function recordingEmail() {
  const sent: Sent[] = [];
  const EMAIL = { send: async (m: Sent) => (sent.push(m), { messageId: `m${sent.length}` }) };
  return { sent, binding: EMAIL as unknown as SendEmail };
}

const tokenIn = (text: string) => /verify-email\?token=([\w-]+)/.exec(text)?.[1] ?? '';

async function register(client: TestClient) {
  seq++;
  const email = `verify-${seq}-${Date.now()}@example.com`;
  const res = await client.post('/api/v1/registration', {
    restaurantName: 'Masala House',
    slug: `masala-verify-${seq}-${Date.now() % 100000}`,
    ownerName: 'Asha',
    email,
    password: PASSWORD,
    phone: '+919876543210',
  });
  expect(res.status).toBe(201);
  return { email, res };
}

describe('who has to verify (D-245)', () => {
  it('an owner does; the same unverified account does not as staff', async () => {
    const { email, res } = await register(testClient());
    expect(res.body?.data.user.mustVerifyEmail).toBe(true);
    const owner = testClient();
    const login = await owner.post('/api/v1/auth/login', { email, password: PASSWORD });
    expect(login.body?.data.user).toMatchObject({ emailVerified: false, mustVerifyEmail: true });
    expect((await owner.get('/api/v1/tenant')).body?.error.code).toBe('EMAIL_NOT_VERIFIED');

    // Staff of another restaurant, but still an owner of their own: still frozen.
    const staff = await createUser({ emailVerifiedAt: null });
    const { tenant } = await tenantWithMember();
    await addMember(tenant.id, staff.id, { role: 'restaurant_manager' });
    const client = testClient();
    const staffLogin = await client.post('/api/v1/auth/login', {
      email: staff.email,
      password: staff.password,
    });
    expect(staffLogin.body?.data.user).toMatchObject({
      emailVerified: false,
      mustVerifyEmail: false,
    });
    await client.post('/api/v1/auth/switch-tenant', { tenantId: tenant.id });
    expect((await client.get('/api/v1/tenant')).status).toBe(200);

    const other = await tenantWithMember();
    await addMember(other.tenant.id, staff.id, { role: 'owner' });
    expect((await client.get('/api/v1/tenant')).body?.error.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('a Super Admin does', async () => {
    const admin = await createUser({ emailVerifiedAt: null, platformRole: 'super_admin' });
    const client = await signIn(admin.email, admin.password);
    expect((await client.get('/api/v1/platform/tenants')).body?.error.code).toBe(
      'EMAIL_NOT_VERIFIED',
    );
  });
});

describe('email verification (D-227)', () => {
  it('sends the verification email at sign-up and freezes everything but Account until opened', async () => {
    const mail = recordingEmail();
    const client = testClient({
      env: { EMAIL: mail.binding, APP_BASE_URL: 'https://dinegrid.in' },
    });
    const { email, res } = await register(client);

    expect(res.body?.data.user.emailVerified).toBe(false);
    expect(res.body?.data.verification).toEqual({ emailed: 'sent' });
    expect(mail.sent).toHaveLength(1);
    const message = mail.sent[0];
    expect(message?.to).toBe(email);
    expect(message?.subject).toBe('Verify your email address');
    for (const line of [
      'DineGrid',
      'Verify your email address',
      'Hi Asha,',
      'Welcome to DineGrid! Please verify your email address to complete your account registration.',
      'Email verification',
      'Verify your email',
      'Secure, one-time verification link',
      "This verification link expires in 30 minutes. If you didn't create this account, you can ignore this email.",
      'DineGrid · Restaurant management made simple',
    ]) {
      expect(message?.text).toContain(line);
    }
    expect(message?.text).toMatch(/https:\/\/dinegrid\.in\/verify-email\?token=/);

    // Only the hash is stored.
    const token = tokenIn(message?.text ?? '');
    const stored = await db.select().from(emailVerificationTokens).all();
    expect(stored.some((r) => r.tokenHash === token)).toBe(false);
    expect(stored.some((r) => r.email === email)).toBe(true);

    // Frozen: tenant and restaurant routes refuse; the account itself works.
    const frozen = await client.get('/api/v1/tenant');
    expect(frozen.status).toBe(403);
    expect(frozen.body?.error.code).toBe('EMAIL_NOT_VERIFIED');
    expect((await client.get('/api/v1/tenant/branches')).status).toBe(403);
    expect((await client.get('/api/v1/auth/me')).body?.data.user.emailVerified).toBe(false);

    const verified = await testClient().post('/api/v1/auth/verify-email', { token });
    expect(verified.status).toBe(200);
    expect(verified.body?.data).toEqual({ verified: true, email });
    expect((await client.get('/api/v1/tenant')).status).toBe(200);
    expect((await client.get('/api/v1/auth/me')).body?.data.user.emailVerified).toBe(true);

    // One use only.
    const again = await testClient().post('/api/v1/auth/verify-email', { token });
    expect(again.status).toBe(400);
  });

  it('expires after 30 minutes, and a newer link ends the older one', async () => {
    const clock = manualClock(Date.now());
    const mail = recordingEmail();
    const client = testClient({ clock, env: { EMAIL: mail.binding } });
    await register(client);
    const first = tokenIn(mail.sent[0]?.text ?? '');

    const resent = await client.post('/api/v1/auth/resend-verification', {});
    expect(resent.body?.data).toEqual({ emailed: 'sent' });
    const second = tokenIn(mail.sent[1]?.text ?? '');
    expect(second).not.toBe(first);
    expect(
      (await testClient({ clock }).post('/api/v1/auth/verify-email', { token: first })).status,
    ).toBe(400);

    clock.advance(30 * MINUTE_MS);
    expect(
      (await testClient({ clock }).post('/api/v1/auth/verify-email', { token: second })).status,
    ).toBe(400);
  });

  it('limits resends, and refuses them once verified', async () => {
    const client = testClient();
    await register(client);
    for (let i = 0; i < 5; i++) {
      const res = await client.post('/api/v1/auth/resend-verification', {});
      expect(res.status).toBe(200);
      // Local and test runs without an email service get the link back.
      expect(res.body?.data.emailed).toBe('not_configured');
      expect(res.body?.data.devUrl).toMatch(/\/verify-email\?token=/);
    }
    expect((await client.post('/api/v1/auth/resend-verification', {})).status).toBe(429);

    const { client: verified } = await tenantWithMember();
    expect((await verified.post('/api/v1/auth/resend-verification', {})).status).toBe(409);
  });

  it('lets an unverified account correct its address with its password', async () => {
    const mail = recordingEmail();
    const client = testClient({ env: { EMAIL: mail.binding } });
    const { email } = await register(client);
    const taken = await createUser();

    const wrong = await client.post('/api/v1/auth/change-email', {
      email: `fixed-${seq}@example.com`,
      password: 'not the password',
    });
    expect(wrong.status).toBe(422);
    const clash = await client.post('/api/v1/auth/change-email', {
      email: taken.email,
      password: PASSWORD,
    });
    expect(clash.status).toBe(409);

    const fixed = `fixed-${seq}-${Date.now()}@example.com`;
    const res = await client.post('/api/v1/auth/change-email', {
      email: fixed,
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
    expect(res.body?.data).toEqual({ emailed: 'sent', email: fixed });
    expect(mail.sent.at(-1)?.to).toBe(fixed);
    // The link sent to the old address no longer verifies anything.
    const old = tokenIn(mail.sent[0]?.text ?? '');
    expect((await testClient().post('/api/v1/auth/verify-email', { token: old })).status).toBe(400);

    const token = tokenIn(mail.sent.at(-1)?.text ?? '');
    expect((await testClient().post('/api/v1/auth/verify-email', { token })).body?.data.email).toBe(
      fixed,
    );
    const row = await db.select().from(users).where(eq(users.email, fixed)).get();
    expect(row?.emailVerifiedAt).not.toBeNull();
    expect(await db.select().from(users).where(eq(users.email, email)).get()).toBeUndefined();

    // Verified addresses are not changed here.
    expect(
      (await client.post('/api/v1/auth/change-email', { email: `x${fixed}`, password: PASSWORD }))
        .status,
    ).toBe(409);
  });

  it('refuses a token that was never issued', async () => {
    const res = await testClient().post('/api/v1/auth/verify-email', {
      token: 'a'.repeat(43),
    });
    expect(res.status).toBe(400);
    expect(await sha256Hex('a'.repeat(43))).toHaveLength(64);
  });
});

describe('forgot password (D-227)', () => {
  it('emails a 30-minute link to an account, and answers the same for unknown addresses', async () => {
    const mail = recordingEmail();
    const client = testClient({ env: { EMAIL: mail.binding } });
    const user = await createUser({ displayName: 'Ravi' });

    const known = await client.post('/api/v1/auth/forgot-password', { email: user.email });
    const unknown = await client.post('/api/v1/auth/forgot-password', {
      email: `nobody-${Date.now()}@example.com`,
    });
    expect(known.status).toBe(200);
    expect(known.body).toEqual(unknown.body);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]?.subject).toBe('Reset your DineGrid password');
    expect(mail.sent[0]?.text).toContain('This link expires in 30 minutes.');

    const token = /reset-password#token=([\w-]+)/.exec(mail.sent[0]?.text ?? '')?.[1];
    const reset = await testClient().post('/api/v1/auth/reset-password', {
      token,
      newPassword: 'a brand new password',
    });
    expect(reset.status).toBe(200);
    expect((await signIn(user.email, 'a brand new password')).constructor).toBeDefined();
  });

  it('sends at most three links an hour to one address, without saying so', async () => {
    const mail = recordingEmail();
    const user = await createUser();
    for (let i = 0; i < 5; i++) {
      const res = await testClient({ env: { EMAIL: mail.binding } }).post(
        '/api/v1/auth/forgot-password',
        { email: user.email },
      );
      expect(res.status).toBe(200);
    }
    expect(mail.sent).toHaveLength(3);
  });

  it('does not reset Super Admin passwords by email', async () => {
    const mail = recordingEmail();
    const admin = await createUser({ platformRole: 'super_admin' });
    await testClient({ env: { EMAIL: mail.binding } }).post('/api/v1/auth/forgot-password', {
      email: admin.email,
    });
    expect(mail.sent).toHaveLength(0);
  });
});
