import { describe, expect, it } from 'vitest';
import {
  callbackUrlSchema,
  canRequestAgain,
  INTEGRATION_TRANSITIONS,
  integrationDecisionSchema,
  integrationWebhookSchema,
  requestIntegrationSchema,
  signedPayload,
} from './integrations';

describe('integration rules (D-216)', () => {
  it('needs a reason to turn down, suspend or revoke, not to approve or resume', () => {
    expect(integrationDecisionSchema.safeParse({ action: 'approve' }).success).toBe(true);
    expect(integrationDecisionSchema.safeParse({ action: 'resume', note: null }).success).toBe(
      true,
    );
    for (const action of ['reject', 'suspend', 'revoke']) {
      expect(integrationDecisionSchema.safeParse({ action, note: null }).success).toBe(false);
      expect(integrationDecisionSchema.safeParse({ action, note: 'Why' }).success).toBe(true);
    }
  });

  it('moves only along the allowed transitions', () => {
    expect(INTEGRATION_TRANSITIONS.approve.from).toEqual(['requested']);
    expect(INTEGRATION_TRANSITIONS.resume).toEqual({ from: ['suspended'], to: 'approved' });
    expect(INTEGRATION_TRANSITIONS.revoke.from).not.toContain('rejected');
    expect(canRequestAgain('rejected')).toBe(true);
    expect(canRequestAgain('revoked')).toBe(true);
    expect(canRequestAgain('suspended')).toBe(false);
  });

  it('checks requests, callback addresses and the webhook body', () => {
    const base = {
      branchId: '0190d6a4-4b8e-7c2a-9a51-1b2c3d4e5f60',
      provider: 'zomato',
      externalStoreId: 'ZM-1',
      partnerName: 'Partner',
    };
    expect(requestIntegrationSchema.safeParse(base).success).toBe(true);
    expect(requestIntegrationSchema.safeParse({ ...base, provider: 'ubereats' }).success).toBe(
      false,
    );
    expect(requestIntegrationSchema.safeParse({ ...base, externalStoreId: 'a b' }).success).toBe(
      false,
    );
    expect(callbackUrlSchema.safeParse({ callbackUrl: 'https://p.example/x' }).success).toBe(true);
    expect(callbackUrlSchema.safeParse({ callbackUrl: 'http://p.example/x' }).success).toBe(false);
    expect(callbackUrlSchema.safeParse({ callbackUrl: null }).success).toBe(true);
    expect(
      integrationWebhookSchema.safeParse({
        event: 'order.cancelled',
        externalOrderId: 'A1',
        reason: 'x',
      }).success,
    ).toBe(true);
    expect(integrationWebhookSchema.safeParse({ event: 'order.updated' }).success).toBe(false);
    expect(signedPayload('1700000000', '{}')).toBe('1700000000.{}');
  });
});
