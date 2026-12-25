import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS, auditLogQuerySchema, platformAuditLogQuerySchema } from './audit';
import { listTenantsQuerySchema, suspendTenantSchema, tenantNoteSchema } from './platform-admin';
import { TENANT_TRANSITIONS } from './platform';

describe('audit vocabulary', () => {
  it('uses dotted lower-case action names (matches the database CHECK)', () => {
    for (const action of AUDIT_ACTIONS) expect(action).toMatch(/^[a-z_]+\.[a-z_]+$/);
    expect(new Set(AUDIT_ACTIONS).size).toBe(AUDIT_ACTIONS.length);
  });

  it('parses audit-log queries with defaults and bounds', () => {
    expect(auditLogQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(auditLogQuerySchema.parse({ limit: '10' }).limit).toBe(10);
    expect(auditLogQuerySchema.safeParse({ limit: '201' }).success).toBe(false);
    expect(auditLogQuerySchema.safeParse({ action: 'branch.no_such_action' }).success).toBe(false);
    expect(auditLogQuerySchema.safeParse({ cursor: 'x' }).success).toBe(false);
    // The tenant route's schema strips tenantId; only the platform schema reads it.
    const id = '01920000-0000-7000-8000-000000000000';
    expect(auditLogQuerySchema.parse({ tenantId: id })).not.toHaveProperty('tenantId');
    expect(platformAuditLogQuerySchema.parse({ tenantId: id }).tenantId).toBe(id);
  });
});

describe('platform admin schemas', () => {
  it('bounds the tenant search', () => {
    expect(listTenantsQuerySchema.parse({ q: '  spice ' }).q).toBe('spice');
    expect(listTenantsQuerySchema.safeParse({ q: 'x'.repeat(41) }).success).toBe(false);
    expect(listTenantsQuerySchema.safeParse({ status: 'deleted' }).success).toBe(false);
  });

  it('requires a suspension reason and rejects extra fields', () => {
    expect(suspendTenantSchema.safeParse({ reason: 'no' }).success).toBe(false);
    expect(suspendTenantSchema.parse({ reason: ' Unpaid ' }).reason).toBe('Unpaid');
    expect(tenantNoteSchema.safeParse({ status: 'active' }).success).toBe(false);
    expect(tenantNoteSchema.parse({})).toEqual({});
  });

  it('defines transitions that never start or end in an unknown state', () => {
    expect(TENANT_TRANSITIONS.approve).toEqual({ from: ['pending'], to: 'active' });
    expect(TENANT_TRANSITIONS.suspend.from).not.toContain('closed');
    expect(TENANT_TRANSITIONS.reactivate).toEqual({ from: ['suspended'], to: 'active' });
  });
});
