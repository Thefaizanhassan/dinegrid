import { env } from 'cloudflare:workers';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { constraintViolation } from '../../db/errors';
import {
  auditLogs,
  mediaAssets,
  subscriptionPlans,
  tenantProfiles,
  tenants,
} from '../../db/schema';
import { newId } from '../../lib/id';
import { testClient } from '../../../test/helpers/http';
import * as fx from '../../../test/helpers/images';
import { addMember, signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';

const db = createDb(env.DB);
const BASE = '/api/v1/tenant/profile';

async function objectKeys(tenantId: string) {
  const list = await env.MEDIA.list({ prefix: `tenants/${tenantId}/` });
  return list.objects.map((o) => o.key).sort();
}

describe('profile', () => {
  it('starts with defaults and saves changes with a version check', async () => {
    const { tenant, user, client } = await tenantWithMember();
    const first = await client.get(BASE);
    expect(first.status).toBe(200);
    expect(first.res.headers.get('cache-control')).toBe('no-store');
    expect(first.body?.data.profile).toMatchObject({
      name: tenant.name,
      slug: tenant.slug,
      primaryColor: '#B4471F',
      fontFamily: 'system',
      logo: null,
      version: 0,
    });

    const saved = await client.patch(BASE, {
      version: 0,
      name: 'Spice Garden',
      legalName: 'Spice Garden Foods Pvt Ltd',
      contactEmail: 'Hello@SpiceGarden.in',
      contactPhone: '+919876543210',
      description: 'South Indian classics',
      websiteUrl: 'https://spicegarden.in',
      primaryColor: '#1a2b3c',
      themeMode: 'dark',
      promoMessage: '10% off on weekdays',
    });
    expect(saved.status).toBe(200);
    expect(saved.body?.data.profile).toMatchObject({
      name: 'Spice Garden',
      contactEmail: 'hello@spicegarden.in',
      primaryColor: '#1A2B3C',
      themeMode: 'dark',
      version: 1,
    });
    expect((await db.select().from(tenants).where(eq(tenants.id, tenant.id)).get())?.name).toBe(
      'Spice Garden',
    );

    // A save from the old version is refused and changes nothing (not even the name).
    const stale = await client.patch(BASE, { version: 0, name: 'Overwritten' });
    expect(stale.status).toBe(409);
    expect((await client.get(BASE)).body?.data.profile.name).toBe('Spice Garden');

    const next = await client.patch(BASE, { version: 1, accentColor: '#000000', websiteUrl: null });
    expect(next.body?.data.profile).toMatchObject({
      version: 2,
      accentColor: '#000000',
      websiteUrl: null,
    });

    const log = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'tenant.profile_updated')))
      .all();
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ actorUserId: user.id, entityId: tenant.id });
    expect(log[0]?.data).toMatchObject({
      changes: { name: { from: tenant.name, to: 'Spice Garden' } },
    });
  });

  it('lets only one of two saves from the same version win', async () => {
    const { client } = await tenantWithMember();
    const results = await Promise.all([
      client.patch(BASE, { version: 0, description: 'A' }),
      client.patch(BASE, { version: 0, description: 'B' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await client.get(BASE)).body?.data.profile.version).toBe(1);
  });

  it('validates every field', async () => {
    const { client } = await tenantWithMember();
    for (const body of [
      { name: 'x' },
      { version: 0 },
      { version: 0, primaryColor: 'red' },
      { version: 0, primaryColor: '#12345' },
      { version: 0, websiteUrl: 'javascript:alert(1)' },
      { version: 0, websiteUrl: 'ftp://example.com' },
      { version: 0, contactEmail: 'nope' },
      { version: 0, contactPhone: '98765' },
      { version: 0, promoMessage: 'x'.repeat(141) },
      { version: 0, fontFamily: 'comic-sans' },
      { version: 0, tenantId: newId() },
    ]) {
      expect((await client.patch(BASE, body)).status, JSON.stringify(body)).toBe(422);
    }
  });

  it('the database refuses invalid profile values', async () => {
    const { tenant, client } = await tenantWithMember();
    await client.patch(BASE, { version: 0, description: 'ok' });
    for (const values of [
      { primaryColor: '#zzzzzz' },
      { websiteUrl: 'javascript:alert(1)' },
      { themeMode: 'neon' as 'dark' },
      { contactEmail: 'UPPER@EXAMPLE.COM' },
      { version: 0 },
    ]) {
      const error = await db
        .update(tenantProfiles)
        .set(values)
        .where(eq(tenantProfiles.tenantId, tenant.id))
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(constraintViolation(error)?.kind, JSON.stringify(values)).toBe('check');
    }
  });

  it('every member can read it; only owners and restaurant managers can change it', async () => {
    const { tenant } = await tenantWithMember();
    const waiter = await createUser();
    await addMember(tenant.id, waiter.id, { role: 'waiter' });
    const w = await signIn(waiter.email, waiter.password);
    expect((await w.get(BASE)).status).toBe(200);
    expect((await w.patch(BASE, { version: 0, description: 'x' })).status).toBe(403);
    expect((await w.upload(`${BASE}/logo`, fx.bytes(fx.PNG_120x80), 'image/png')).status).toBe(403);
    expect((await w.delete(`${BASE}/logo`)).status).toBe(403);
    const manager = await createUser();
    await addMember(tenant.id, manager.id, { role: 'restaurant_manager' });
    const m = await signIn(manager.email, manager.password);
    expect((await m.patch(BASE, { version: 0, description: 'x' })).status).toBe(200);
    expect((await testClient().get(BASE)).status).toBe(401);
  });

  it('is isolated per restaurant', async () => {
    const a = await tenantWithMember();
    const b = await tenantWithMember();
    await a.client.patch(BASE, { version: 0, description: 'A only' });
    expect((await b.client.get(BASE)).body?.data.profile.description).toBeNull();
    await a.client.upload(`${BASE}/logo`, fx.bytes(fx.PNG_120x80), 'image/png');
    expect((await b.client.get(BASE)).body?.data.profile.logo).toBeNull();
  });

  it('needs a usable subscription to change', async () => {
    const { client } = await tenantWithMember({
      subscription: { currentPeriodEnd: Date.UTC(2020, 0, 1) },
    });
    expect((await client.get(BASE)).status).toBe(200);
    expect((await client.patch(BASE, { version: 0, description: 'x' })).status).toBe(402);
    expect((await client.upload(`${BASE}/logo`, fx.bytes(fx.PNG_120x80), 'image/png')).status).toBe(
      402,
    );
  });
});

describe('logo and banner uploads', () => {
  it("heads the console: the session lists the restaurant's logo until it is removed", async () => {
    const { client } = await tenantWithMember();
    const logoOf = async () =>
      (await client.get('/api/v1/auth/me')).body?.data.memberships[0].logoUrl as string | null;
    expect(await logoOf()).toBeNull();
    const res = await client.upload(`${BASE}/logo`, fx.bytes(fx.PNG_120x80), 'image/png');
    expect(await logoOf()).toBe(res.body?.data.profile.logo.url);
    expect((await client.delete(`${BASE}/logo`)).status).toBe(200);
    expect(await logoOf()).toBeNull();
  });

  it('stores a checked image in R2 under the tenant, serves it publicly, and audits it', async () => {
    const { tenant, client } = await tenantWithMember();
    const res = await client.upload(`${BASE}/logo`, fx.bytes(fx.PNG_120x80), 'image/png');
    expect(res.status).toBe(200);
    const logo = res.body?.data.profile.logo;
    expect(logo).toMatchObject({
      contentType: 'image/png',
      width: 120,
      height: 80,
      url: `/api/v1/media/${logo.id}`,
    });
    expect(await objectKeys(tenant.id)).toEqual([`tenants/${tenant.id}/branding/${logo.id}.png`]);

    const served = await testClient().get(logo.url);
    expect(served.status).toBe(200);
    expect(served.res.headers.get('content-type')).toBe('image/png');
    expect(served.res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(served.res.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(served.res.headers.get('cache-control')).toContain('immutable');
    expect(served.bytes).toEqual(fx.bytes(fx.PNG_120x80));
    const etag = served.res.headers.get('etag') ?? '';
    expect((await testClient().get(logo.url, { 'if-none-match': etag })).status).toBe(304);

    const entry = await db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'tenant.branding_image_set')),
      )
      .get();
    expect(entry?.data).toMatchObject({
      purpose: 'logo',
      mediaId: logo.id,
      byteSize: logo.byteSize,
    });
  });

  it('accepts JPEG and WebP banners of the right size', async () => {
    const { client } = await tenantWithMember();
    expect(
      (await client.upload(`${BASE}/banner`, fx.bytes(fx.PNG_800x200), 'image/png')).status,
    ).toBe(200);
    for (const [name, type] of [
      ['JPEG_120x80', 'image/jpeg'],
      ['WEBP_LOSSY_120x80', 'image/webp'],
      ['WEBP_ALPHA_120x80', 'image/webp'],
    ] as const) {
      const res = await client.upload(`${BASE}/logo`, fx.bytes(fx[name]), type);
      expect(res.status, name).toBe(200);
      expect(res.body?.data.profile.logo.contentType).toBe(type);
    }
  });

  it('replacing an image deletes the old object; removing deletes the current one', async () => {
    const { tenant, client } = await tenantWithMember();
    const first = await client.upload(`${BASE}/logo`, fx.bytes(fx.PNG_120x80), 'image/png');
    const firstId = first.body?.data.profile.logo.id as string;
    const second = await client.upload(`${BASE}/logo`, fx.bytes(fx.JPEG_120x80), 'image/jpeg');
    const secondId = second.body?.data.profile.logo.id as string;
    expect(await objectKeys(tenant.id)).toEqual([`tenants/${tenant.id}/branding/${secondId}.jpg`]);
    expect((await testClient().get(`/api/v1/media/${firstId}`)).status).toBe(404);
    const old = await db.select().from(mediaAssets).where(eq(mediaAssets.id, firstId)).get();
    expect(old?.deletedAt).not.toBeNull();
    expect(old?.purgedAt).not.toBeNull();

    const removed = await client.delete(`${BASE}/logo`);
    expect(removed.body?.data.profile.logo).toBeNull();
    expect(await objectKeys(tenant.id)).toEqual([]);
    expect((await testClient().get(`/api/v1/media/${secondId}`)).status).toBe(404);
    expect((await client.delete(`${BASE}/logo`)).status).toBe(200);
  });

  it('refuses what is not a matching PNG, JPEG or WebP within limits', async () => {
    const { tenant, client } = await tenantWithMember();
    const text = (s: string) => new TextEncoder().encode(s);
    const cases: [Uint8Array, string, number][] = [
      [
        text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
        'image/svg+xml',
        422,
      ],
      [text('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/png', 422],
      [text('<html><script>alert(1)</script></html>'), 'image/jpeg', 422],
      [fx.bytes(fx.JPEG_120x80), 'image/png', 422], // contents do not match the type
      [fx.bytes(fx.PNG_32x32), 'image/png', 422], // too small for a logo
      [fx.bytes(fx.PNG_120x80), 'application/octet-stream', 422],
      [new Uint8Array(), 'image/png', 422],
      [new Uint8Array(1024 * 1024 + 1), 'image/png', 413],
    ];
    for (const [body, type, status] of cases) {
      expect(
        (await client.upload(`${BASE}/logo`, body, type)).status,
        `${type} ${body.byteLength}`,
      ).toBe(status);
    }
    // A logo-sized image is too small for a banner.
    expect(
      (await client.upload(`${BASE}/banner`, fx.bytes(fx.PNG_120x80), 'image/png')).status,
    ).toBe(422);
    expect(await objectKeys(tenant.id)).toEqual([]);
    expect(
      await db.select().from(mediaAssets).where(eq(mediaAssets.tenantId, tenant.id)).all(),
    ).toEqual([]);
  });

  it('respects the plan storage limit', async () => {
    const starter = await db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.code, 'starter'))
      .get();
    await db
      .update(subscriptionPlans)
      .set({ maxStorageMb: 1 })
      .where(eq(subscriptionPlans.id, starter!.id));
    try {
      const { tenant, client } = await tenantWithMember({ subscription: { plan: 'starter' } });
      // Pretend a 1 MB banner is already stored.
      const id = newId();
      await db.insert(mediaAssets).values({
        id,
        tenantId: tenant.id,
        purpose: 'banner',
        r2Key: `tenants/${tenant.id}/branding/${id}.png`,
        contentType: 'image/png',
        byteSize: 1024 * 1024,
        width: 800,
        height: 200,
        sha256: '0'.repeat(64),
        createdAt: 0,
      });
      const res = await client.upload(`${BASE}/logo`, fx.bytes(fx.PNG_120x80), 'image/png');
      expect(res.status).toBe(403);
      expect(res.body?.error).toMatchObject({
        code: 'PLAN_LIMIT_REACHED',
        details: { limit: 'maxStorageMb', max: 1 },
      });
      expect(await objectKeys(tenant.id)).toEqual([]);
    } finally {
      await db
        .update(subscriptionPlans)
        .set({ maxStorageMb: 1024 })
        .where(eq(subscriptionPlans.id, starter!.id));
    }
  });

  it('the database ties images to their restaurant', async () => {
    const a = await tenantWithMember();
    const b = await tenantWithMember();
    const res = await a.client.upload(`${BASE}/logo`, fx.bytes(fx.PNG_120x80), 'image/png');
    const mediaId = res.body?.data.profile.logo.id as string;
    await b.client.patch(BASE, { version: 0, description: 'b' });
    const error = await db
      .update(tenantProfiles)
      .set({ logoMediaId: mediaId })
      .where(eq(tenantProfiles.tenantId, b.tenant.id))
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(constraintViolation(error)?.kind).toBe('foreign_key');
    // And the key must follow the tenant's prefix.
    const id = newId();
    const bad = await db
      .insert(mediaAssets)
      .values({
        id,
        tenantId: b.tenant.id,
        purpose: 'logo',
        r2Key: `tenants/${a.tenant.id}/branding/${id}.png`,
        contentType: 'image/png',
        byteSize: 10,
        width: 10,
        height: 10,
        sha256: '0'.repeat(64),
        createdAt: 0,
      })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(constraintViolation(bad)?.kind).toBe('check');
  });

  it('serves nothing for unknown or malformed ids', async () => {
    expect((await testClient().get(`/api/v1/media/${newId()}`)).status).toBe(404);
    expect((await testClient().get('/api/v1/media/..%2F..%2Fsecret')).status).toBe(404);
  });
});
