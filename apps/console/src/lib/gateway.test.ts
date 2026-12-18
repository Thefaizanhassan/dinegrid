import { savePaymentGatewaySchema, type PaymentGatewayDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { gatewayInput, toGatewayForm } from './gateway';

const saved: PaymentGatewayDto = {
  provider: 'razorpay',
  keyId: 'rzp_test_Abcdefgh1234',
  mode: 'test',
  keySecretHint: '••••xyz9',
  webhookSecretSet: true,
  enabled: false,
  webhookUrl: 'https://dinegrid.test/api/v1/webhooks/razorpay/token',
  version: 3,
  updatedAt: 1,
  updatedBy: null,
  keysReadable: true,
};

describe('the online payments form', () => {
  it('starts empty, and never fills in a secret', () => {
    expect(toGatewayForm(null)).toEqual({
      keyId: '',
      keySecret: '',
      webhookSecret: '',
      removeWebhookSecret: false,
      enabled: true,
    });
    const form = toGatewayForm(saved);
    expect(form).toMatchObject({
      keyId: saved.keyId,
      keySecret: '',
      webhookSecret: '',
      enabled: false,
    });
  });

  it('leaves out empty secrets so the saved ones are kept', () => {
    const body = gatewayInput({ ...toGatewayForm(saved), keyId: ` ${saved.keyId} ` }, 3);
    expect(body).toEqual({
      version: 3,
      keyId: saved.keyId,
      removeWebhookSecret: false,
      enabled: false,
    });
    expect(savePaymentGatewaySchema.safeParse(body).success).toBe(true);
  });

  it('sends new secrets, and none when the webhook secret is being removed', () => {
    const form = { ...toGatewayForm(null), keyId: saved.keyId, keySecret: ' secret-123456 ' };
    expect(gatewayInput({ ...form, webhookSecret: 'hook-secret-1' }, null)).toMatchObject({
      version: null,
      keySecret: 'secret-123456',
      webhookSecret: 'hook-secret-1',
    });
    const removing = gatewayInput(
      { ...form, webhookSecret: 'hook-secret-1', removeWebhookSecret: true },
      2,
    );
    expect(removing).not.toHaveProperty('webhookSecret');
    expect(removing.removeWebhookSecret).toBe(true);
  });
});
