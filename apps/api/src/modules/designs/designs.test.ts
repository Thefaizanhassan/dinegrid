import { env } from 'cloudflare:workers';
import { DEFAULT_QR_DESIGN, defaultDesign } from '@dinegrid/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs } from '../../db/schema';
import { testClient } from '../../../test/helpers/http';
import { addMember, signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';

const db = createDb(env.DB);
const G = '/api/v1/tenant/designs/guest';
const Q = '/api/v1/tenant/designs/qr';

const neon = { ...defaultDesign('neon-chaat'), headline: 'Street eats late' };

describe('guest-menu design', () => {
  it('drafts, publishes and discards with a version check', async () => {
    const { tenant, client } = await tenantWithMember();
    const start = await client.get(G);
    expect(start.status).toBe(200);
    expect(start.body?.data.design).toMatchObject({
      draft: defaultDesign(),
      published: null,
      hasChanges: false,
      version: 0,
    });

    const draft = await client.put(`${G}/draft`, { version: 0, design: neon });
    expect(draft.status).toBe(200);
    expect(draft.body?.data.design).toMatchObject({ draft: neon, published: null, version: 1 });
    expect(draft.body?.data.design.hasChanges).toBe(true);

    // A stale save is refused and changes nothing.
    expect((await client.put(`${G}/draft`, { version: 0, design: defaultDesign() })).status).toBe(
      409,
    );

    const live = await client.post(`${G}/publish`, { version: 1 });
    expect(live.status).toBe(200);
    expect(live.body?.data.design).toMatchObject({
      published: neon,
      hasChanges: false,
      version: 2,
    });

    // Another draft, then discard: the draft goes back to what guests see.
    await client.put(`${G}/draft`, { version: 2, design: defaultDesign('ticket-counter') });
    const back = await client.post(`${G}/discard`, { version: 3 });
    expect(back.body?.data.design).toMatchObject({ draft: neon, published: neon, version: 4 });

    const log = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, tenant.id),
          eq(auditLogs.action, 'tenant.guest_design_published'),
        ),
      )
      .all();
    expect(log).toHaveLength(1);
  });

  it('refuses to publish colours that fail contrast, and bad input', async () => {
    const { client } = await tenantWithMember();
    const unreadable = { ...neon, colours: { text: '#17171C' } };
    await client.put(`${G}/draft`, { version: 0, design: unreadable });
    const res = await client.post(`${G}/publish`, { version: 1 });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toContain('Text on cards');
    expect((await client.get(G)).body?.data.design.published).toBeNull();

    const bad = await client.put(`${G}/draft`, {
      version: 1,
      design: { ...neon, templateId: 'nope', colours: { text: 'red' } },
    });
    expect(bad.status).toBe(422);
  });

  it('shows guests only the published design', async () => {
    const { client } = await tenantWithMember();
    const outlet = await client.post('/api/v1/tenant/branches', {
      name: 'Indiranagar',
      code: 'DES-1',
      addressLine1: '100 Feet Road',
      city: 'Bengaluru',
      stateCode: '29',
      postalCode: '560038',
    });
    const branchId = outlet.body?.data.branch.id as string;
    const floor = await client.post(`/api/v1/tenant/branches/${branchId}/floors`, { name: 'G' });
    const table = await client.post(`/api/v1/tenant/branches/${branchId}/tables`, {
      floorId: floor.body?.data.floor.id,
      code: 'T1',
      seats: 2,
    });
    const url = `/api/v1/public/tables/${table.body?.data.table.qr.token as string}`;
    await client.put(`${G}/draft`, { version: 0, design: neon });
    expect((await testClient().get(url)).body?.data.restaurant.design).toBeNull();
    await client.post(`${G}/publish`, { version: 1 });
    expect((await testClient().get(url)).body?.data.restaurant.design).toEqual(neon);
  });

  it('lets every member read; only managers change; isolated per restaurant', async () => {
    const a = await tenantWithMember();
    const b = await tenantWithMember();
    await a.client.put(`${G}/draft`, { version: 0, design: neon });
    expect((await b.client.get(G)).body?.data.design.version).toBe(0);

    const waiter = await createUser();
    await addMember(a.tenant.id, waiter.id, { role: 'waiter' });
    const w = await signIn(waiter.email, waiter.password);
    expect((await w.get(G)).body?.data.design.draft.templateId).toBe('neon-chaat');
    expect((await w.put(`${G}/draft`, { version: 1, design: neon })).status).toBe(403);
    expect((await w.post(`${G}/publish`, { version: 1 })).status).toBe(403);
    expect((await w.put(Q, { version: 0, design: DEFAULT_QR_DESIGN })).status).toBe(403);
    expect((await testClient().get(G)).status).toBe(401);
  });
});

describe('QR design', () => {
  it('saves a readable design and refuses an unreadable one', async () => {
    const { tenant, client } = await tenantWithMember();
    const start = await client.get(Q);
    expect(start.body?.data.design).toEqual({
      design: DEFAULT_QR_DESIGN,
      version: 0,
      updatedAt: null,
    });

    const styled = {
      qr: { ...DEFAULT_QR_DESIGN.qr, foreground: '#3D101B', modules: 'dots', eyes: 'circle' },
      stand: { ...DEFAULT_QR_DESIGN.stand, kind: 'standee', headline: 'Scan, order, relax' },
    };
    const saved = await client.put(Q, { version: 0, design: styled });
    expect(saved.status).toBe(200);
    expect(saved.body?.data.design).toMatchObject({ design: styled, version: 1 });
    expect((await client.put(Q, { version: 0, design: styled })).status).toBe(409);

    const faint = { ...styled, qr: { ...styled.qr, foreground: '#BBBBBB' } };
    expect((await client.put(Q, { version: 1, design: faint })).status).toBe(422);
    const inverted = {
      ...styled,
      qr: { ...styled.qr, foreground: '#FFFFFF', background: '#000000', eyeColour: '#FFFFFF' },
    };
    expect((await client.put(Q, { version: 1, design: inverted })).status).toBe(422);

    const log = await db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'tenant.qr_design_updated')),
      )
      .all();
    expect(log).toHaveLength(1);
  });
});
