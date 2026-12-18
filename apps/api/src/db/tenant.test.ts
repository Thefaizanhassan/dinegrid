import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { addMember, createTenant } from '../../test/helpers/tenants';
import { createUser } from '../../test/helpers/users';
import { createDb } from './client';
import { memberships, type NewMembership } from './schema';
import { TenantDb } from './tenant';

describe('TenantDb', () => {
  it('scope() restricts queries to its own tenant', async () => {
    const a = await createTenant();
    const b = await createTenant();
    const user = await createUser();
    await addMember(a.id, user.id);
    await addMember(b.id, user.id);

    const tdb = new TenantDb(createDb(env.DB), a.id);
    const rows = await tdb.db
      .select()
      .from(memberships)
      .where(tdb.scope(memberships.tenantId))
      .all();
    expect(rows.map((r) => r.tenantId)).toEqual([a.id]);
  });

  it('row() stamps its tenant id over any supplied one', () => {
    const tdb = new TenantDb(createDb(env.DB), 'tenant-a');
    const row = tdb.row<NewMembership>({
      tenantId: 'tenant-b',
      userId: 'u',
      role: 'waiter',
      allBranches: false,
      status: 'active',
      createdAt: 1,
      updatedAt: 1,
    });
    expect(row.tenantId).toBe('tenant-a');
  });
});
