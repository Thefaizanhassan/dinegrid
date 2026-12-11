import {
  GatewayRefused,
  GatewayRejected,
  GatewayUnreachable,
  type GatewayCredentials,
  type GatewayPayment,
  type GatewayPaymentStatus,
  type PaymentGateway,
} from './gateway';

/**
 * Razorpay, with the restaurant's own keys (Task 4.5, D-189, D-195). Orders API, Payments
 * API (fetch, capture). Amounts in paise, currency INR. Keys go only in the Authorization
 * header and are never logged.
 */
const API = 'https://api.razorpay.com/v1';
const TIMEOUT_MS = 10_000;

const STATUSES: readonly GatewayPaymentStatus[] = [
  'created',
  'authorized',
  'captured',
  'refunded',
  'failed',
];

type RazorpayPayment = {
  id: string;
  order_id?: string | null;
  status: string;
  amount: number;
  currency: string;
  method?: string | null;
};

export function toGatewayPayment(p: RazorpayPayment): GatewayPayment {
  return {
    id: p.id,
    orderId: p.order_id ?? null,
    status: (STATUSES as readonly string[]).includes(p.status)
      ? (p.status as GatewayPaymentStatus)
      : 'failed',
    amountMinor: p.amount,
    currency: p.currency,
    method: p.method ?? null,
  };
}

export function razorpayGateway(
  credentials: GatewayCredentials,
  fetcher: typeof fetch = fetch,
): PaymentGateway {
  const auth = `Basic ${btoa(`${credentials.keyId}:${credentials.keySecret}`)}`;

  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown) {
    let res: Response;
    try {
      res = await fetcher(`${API}${path}`, {
        method,
        headers: {
          authorization: auth,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (cause) {
      throw new GatewayUnreachable('Razorpay could not be reached', { cause });
    }
    const json = (await res.json().catch(() => null)) as
      (T & { error?: { code?: string; description?: string } }) | null;
    return { status: res.status, json };
  }

  function fail(status: number, json: { error?: { description?: string } } | null): never {
    if (status === 401) throw new GatewayRejected();
    if (status >= 500 || status === 429) throw new GatewayUnreachable();
    throw new GatewayRefused(json?.error?.description ?? `Razorpay answered ${status}`);
  }

  return {
    async createOrder({ amountMinor, receipt, notes }) {
      const { status, json } = await call<{ id: string; amount: number }>('POST', '/orders', {
        amount: amountMinor,
        currency: 'INR',
        receipt,
        notes,
        payment_capture: true,
      });
      if (status !== 200 || !json?.id) fail(status, json);
      return { id: json.id, amountMinor: json.amount };
    },

    async fetchPayment(paymentId) {
      const { status, json } = await call<RazorpayPayment>(
        'GET',
        `/payments/${encodeURIComponent(paymentId)}`,
      );
      if (status === 400 || status === 404) return null;
      if (status !== 200 || !json?.id) fail(status, json);
      return toGatewayPayment(json);
    },

    async capturePayment(paymentId, amountMinor) {
      const { status, json } = await call<RazorpayPayment>(
        'POST',
        `/payments/${encodeURIComponent(paymentId)}/capture`,
        { amount: amountMinor, currency: 'INR' },
      );
      if (status !== 200 || !json?.id) fail(status, json);
      return toGatewayPayment(json);
    },

    async checkCredentials() {
      const { status, json } = await call<unknown>('GET', '/orders?count=1');
      if (status === 200) return 'ok';
      if (status === 401) return 'rejected';
      fail(status, json as null);
    },
  };
}
