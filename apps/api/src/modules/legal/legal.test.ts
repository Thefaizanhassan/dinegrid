import { env } from 'cloudflare:workers';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs } from '../../db/schema';
import { testClient } from '../../../test/helpers/http';
import { signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';

const db = createDb(env.DB);

async function superAdmin() {
  const user = await createUser({ platformRole: 'super_admin' });
  return signIn(user.email, user.password);
}

describe('legal pages (D-219)', () => {
  it('anyone reads the starting text, with missing details marked', async () => {
    const guest = testClient();
    const list = await guest.get('/api/v1/legal');
    expect(list.status).toBe(200);
    expect(list.body.data.pages).toHaveLength(10);
    expect(list.body.data.pages[0]).toMatchObject({
      slug: 'terms',
      title: 'Terms of Service',
      updatedAt: null,
    });

    const privacy = await guest.get('/api/v1/legal/privacy');
    expect(privacy.status).toBe(200);
    expect(privacy.body.data.page.body).toContain('⟦Company legal name⟧');
    expect(privacy.body.data.page.body).not.toContain('{{');
    expect(privacy.body.data.page.missing).toContain('Privacy contact email');

    expect((await guest.get('/api/v1/legal/nope')).status).toBe(404);
    expect((await guest.get('/api/v1/legal/..%2Fterms')).status).toBe(404);
  });

  it('only the Super Admin edits; details fill every page; a page can go back to the start', async () => {
    const anonymous = testClient();
    expect((await anonymous.get('/api/v1/platform/legal')).status).toBe(401);
    const { client: owner } = await tenantWithMember();
    expect((await owner.get('/api/v1/platform/legal')).status).toBe(403);
    expect(
      (await owner.put('/api/v1/platform/legal/pages/terms', { title: 'Hacked', body: 'x' }))
        .status,
    ).toBe(403);

    const admin = await superAdmin();
    const view = await admin.get('/api/v1/platform/legal');
    expect(view.status).toBe(200);
    expect(view.body.data.pages.find((p: { slug: string }) => p.slug === 'terms').body).toContain(
      '{{company_name}}',
    );

    const bad = await admin.put('/api/v1/platform/legal/details', { values: { password: 'x' } });
    expect(bad.status).toBe(422);
    const set = await admin.put('/api/v1/platform/legal/details', {
      values: { company_name: 'Example Foods Pvt Ltd', support_email: 'help@example.test' },
    });
    expect(set.status).toBe(200);
    expect(set.body.data.details).toEqual({
      company_name: 'Example Foods Pvt Ltd',
      support_email: 'help@example.test',
    });
    const about = await testClient().get('/api/v1/legal/about');
    expect(about.body.data.page.body).toContain('run by Example Foods Pvt Ltd');
    expect(about.body.data.page.missing).toEqual([]);

    // Clearing a detail brings its marker back.
    await admin.put('/api/v1/platform/legal/details', { values: { support_email: '' } });
    expect((await testClient().get('/api/v1/legal/about')).body.data.page.missing).toEqual([
      'Support email',
    ]);

    expect(
      (await admin.put('/api/v1/platform/legal/pages/terms', { title: ' ', body: 'x' })).status,
    ).toBe(422);
    expect(
      (await admin.put('/api/v1/platform/legal/pages/other', { title: 'T', body: 'x' })).status,
    ).toBe(404);
    const edited = await admin.put('/api/v1/platform/legal/pages/terms', {
      title: 'Terms of Use',
      body: '# Our terms\n\nBy {{company_name}}.',
    });
    expect(edited.status).toBe(200);
    const terms = (await testClient().get('/api/v1/legal/terms')).body.data.page;
    expect(terms).toMatchObject({
      title: 'Terms of Use',
      body: '# Our terms\n\nBy Example Foods Pvt Ltd.',
    });
    expect(terms.updatedAt).toEqual(expect.any(Number));

    const reset = await admin.delete('/api/v1/platform/legal/pages/terms');
    expect(reset.status).toBe(200);
    const back = (await testClient().get('/api/v1/legal/terms')).body.data.page;
    expect(back.title).toBe('Terms of Service');
    expect(back.updatedAt).toBeNull();

    const logged = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityType, 'legal_page'), eq(auditLogs.entityId, 'terms')))
      .all();
    expect(logged.map((l) => l.action).sort()).toEqual(['legal.page_reset', 'legal.page_set']);
    expect(logged.every((l) => l.tenantId === null)).toBe(true);
  });
});
