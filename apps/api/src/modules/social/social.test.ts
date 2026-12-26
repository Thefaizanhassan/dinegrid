import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from '../../db/client';
import { auditLogs } from '../../db/schema';
import { testClient } from '../../../test/helpers/http';
import { signIn, tenantWithMember } from '../../../test/helpers/tenants';
import { createUser } from '../../../test/helpers/users';

const db = createDb(env.DB);
const PUBLIC = '/api/v1/social-links';
const ADMIN = '/api/v1/platform/social-links';

describe('social media links (D-254)', () => {
  it('starts with none; the Super Admin adds, changes and removes them; anyone reads them', async () => {
    const guest = testClient();
    expect((await guest.get(PUBLIC)).body.data.links).toEqual([]);

    const user = await createUser({ platformRole: 'super_admin' });
    const admin = await signIn(user.email, user.password);
    const set = await admin.put(ADMIN, {
      linkedin: 'https://www.linkedin.com/company/dinegrid',
      instagram: 'instagram.com/dinegrid',
      facebook: '',
    });
    expect(set.status).toBe(200);
    expect(set.body.data.links).toMatchObject([
      { platform: 'instagram', url: 'https://instagram.com/dinegrid' },
      { platform: 'linkedin', url: 'https://www.linkedin.com/company/dinegrid' },
    ]);
    // The public answer carries the links only, not who set them.
    expect((await guest.get(PUBLIC)).body.data.links).toEqual([
      { platform: 'instagram', url: 'https://instagram.com/dinegrid' },
      { platform: 'linkedin', url: 'https://www.linkedin.com/company/dinegrid' },
    ]);

    // A platform left out stays; an empty value removes it.
    await admin.put(ADMIN, { instagram: 'https://instagram.com/dinegrid.in' });
    await admin.put(ADMIN, { linkedin: null });
    expect((await guest.get(PUBLIC)).body.data.links).toEqual([
      { platform: 'instagram', url: 'https://instagram.com/dinegrid.in' },
    ]);
    // Saving the same again changes nothing and logs nothing.
    await admin.put(ADMIN, { instagram: 'https://instagram.com/dinegrid.in' });

    const logged = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'social.links_set'))
      .all();
    expect(logged).toHaveLength(3);
    expect(logged.map((l) => l.data)).toContainEqual({
      changes: { linkedin: { from: 'https://www.linkedin.com/company/dinegrid', to: null } },
    });
  });

  it('refuses a link to another site and everyone but the Super Admin', async () => {
    const user = await createUser({ platformRole: 'super_admin' });
    const admin = await signIn(user.email, user.password);
    const bad = await admin.put(ADMIN, { facebook: 'https://example.test/dinegrid' });
    expect(bad.status).toBe(422);
    expect(bad.body?.error.details.fields).toContainEqual(
      expect.objectContaining({ path: 'facebook' }),
    );
    expect((await admin.put(ADMIN, { facebook: 'javascript:alert(1)' })).status).toBe(422);
    expect((await admin.put(ADMIN, {})).status).toBe(422);

    const link = { facebook: 'https://facebook.com/x' };
    expect((await testClient().put(ADMIN, link)).status).toBe(401);
    const { client: owner } = await tenantWithMember();
    expect((await owner.get(ADMIN)).status).toBe(403);
    expect((await owner.put(ADMIN, link)).status).toBe(403);
  });
});
