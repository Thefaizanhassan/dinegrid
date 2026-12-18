import type { PaymentGatewayDto } from '@dinegrid/shared';

/** The Online payments form (Task 4.5). Secrets are never filled in from the server. */
export type GatewayForm = {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  removeWebhookSecret: boolean;
  enabled: boolean;
};

export function toGatewayForm(g: PaymentGatewayDto | null): GatewayForm {
  return {
    keyId: g?.keyId ?? '',
    keySecret: '',
    webhookSecret: '',
    removeWebhookSecret: false,
    enabled: g?.enabled ?? true,
  };
}

/** What is sent: a secret left empty keeps the saved one. */
export function gatewayInput(form: GatewayForm, version: number | null) {
  return {
    version,
    keyId: form.keyId.trim(),
    ...(form.keySecret.trim() ? { keySecret: form.keySecret.trim() } : {}),
    ...(form.webhookSecret.trim() && !form.removeWebhookSecret
      ? { webhookSecret: form.webhookSecret.trim() }
      : {}),
    removeWebhookSecret: form.removeWebhookSecret,
    enabled: form.enabled,
  };
}
