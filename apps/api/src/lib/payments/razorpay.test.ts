import { describe, expect, it } from 'vitest';
import { GatewayRefused, GatewayRejected, GatewayUnreachable } from './gateway';
import { razorpayGateway } from './razorpay';

/** The Razorpay client against a stand-in `fetch`: requests it makes, answers it reads. */

type Sent = { url: string; method: string; headers: Record<string, string>; body: unknown };

function fakeFetch(answer: (sent: Sent) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request: Sent = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: init?.headers as Record<string, string>,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    sent.push(request);
    return answer(request);
  }) as typeof fetch;
  return { fetcher, sent };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const credentials = { keyId: 'rzp_test_Abcdefgh1234', keySecret: 'secret-1234' };

describe('razorpayGateway', () => {
  it('creates an order in paise with the restaurant’s keys in Basic auth', async () => {
    const { fetcher, sent } = fakeFetch(() =>
      json(200, { id: 'order_N1', entity: 'order', amount: 31200, currency: 'INR' }),
    );
    const order = await razorpayGateway(credentials, fetcher).createOrder({
      amountMinor: 31200,
      receipt: 'BLR01/2026-27/000001',
      notes: { bill: 'b1' },
    });
    expect(order).toEqual({ id: 'order_N1', amountMinor: 31200 });
    expect(sent[0]).toMatchObject({
      url: 'https://api.razorpay.com/v1/orders',
      method: 'POST',
      body: {
        amount: 31200,
        currency: 'INR',
        receipt: 'BLR01/2026-27/000001',
        notes: { bill: 'b1' },
        payment_capture: true,
      },
    });
    expect(sent[0]?.headers.authorization).toBe(
      `Basic ${btoa('rzp_test_Abcdefgh1234:secret-1234')}`,
    );
  });

  it('reads a payment, and an unknown one as null', async () => {
    const { fetcher, sent } = fakeFetch(({ url }) =>
      url.endsWith('/pay_Known1')
        ? json(200, {
            id: 'pay_Known1',
            order_id: 'order_N1',
            status: 'captured',
            amount: 31200,
            currency: 'INR',
            method: 'upi',
          })
        : json(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'does not exist' } }),
    );
    const gateway = razorpayGateway(credentials, fetcher);
    expect(await gateway.fetchPayment('pay_Known1')).toEqual({
      id: 'pay_Known1',
      orderId: 'order_N1',
      status: 'captured',
      amountMinor: 31200,
      currency: 'INR',
      method: 'upi',
    });
    expect(await gateway.fetchPayment('pay_Unknown')).toBeNull();
    expect(sent.map((s) => s.method)).toEqual(['GET', 'GET']);
  });

  it('captures an authorised payment for its amount', async () => {
    const { fetcher, sent } = fakeFetch(() =>
      json(200, {
        id: 'pay_A',
        order_id: 'order_N1',
        status: 'captured',
        amount: 500,
        currency: 'INR',
      }),
    );
    const captured = await razorpayGateway(credentials, fetcher).capturePayment('pay_A', 500);
    expect(captured.status).toBe('captured');
    expect(sent[0]).toMatchObject({
      url: 'https://api.razorpay.com/v1/payments/pay_A/capture',
      method: 'POST',
      body: { amount: 500, currency: 'INR' },
    });
  });

  it('refunds part of a payment with our refund id as receipt, and lists refunds', async () => {
    const { fetcher, sent } = fakeFetch(({ method }) =>
      method === 'POST'
        ? json(200, {
            id: 'rfnd_1',
            entity: 'refund',
            payment_id: 'pay_A',
            amount: 20000,
            currency: 'INR',
            receipt: 'ref-1',
            status: 'processed',
          })
        : json(200, {
            entity: 'collection',
            count: 2,
            items: [
              {
                id: 'rfnd_1',
                payment_id: 'pay_A',
                amount: 20000,
                receipt: 'ref-1',
                status: 'processed',
              },
              { id: 'rfnd_2', payment_id: 'pay_A', amount: 100, receipt: null, status: 'pending' },
            ],
          }),
    );
    const gateway = razorpayGateway(credentials, fetcher);
    expect(
      await gateway.refundPayment('pay_A', {
        amountMinor: 20000,
        receipt: 'ref-1',
        notes: { bill: 'b' },
      }),
    ).toEqual({
      id: 'rfnd_1',
      paymentId: 'pay_A',
      amountMinor: 20000,
      status: 'processed',
      receipt: 'ref-1',
    });
    expect(sent[0]).toMatchObject({
      url: 'https://api.razorpay.com/v1/payments/pay_A/refund',
      method: 'POST',
      body: { amount: 20000, speed: 'normal', receipt: 'ref-1', notes: { bill: 'b' } },
    });
    const listed = await gateway.listRefunds('pay_A');
    expect(listed.map((r) => [r.id, r.status, r.receipt])).toEqual([
      ['rfnd_1', 'processed', 'ref-1'],
      ['rfnd_2', 'pending', null],
    ]);
    expect(sent[1]?.url).toBe('https://api.razorpay.com/v1/payments/pay_A/refunds?count=100');
  });

  it('tells wrong keys, a gateway that is down and a refused request apart', async () => {
    const at = (status: number) =>
      razorpayGateway(
        credentials,
        fakeFetch(() => json(status, { error: { description: 'No' } })).fetcher,
      );
    expect(await at(200).checkCredentials()).toBe('ok');
    expect(await at(401).checkCredentials()).toBe('rejected');
    await expect(
      at(401).createOrder({ amountMinor: 100, receipt: 'r', notes: {} }),
    ).rejects.toThrow(GatewayRejected);
    await expect(
      at(503).createOrder({ amountMinor: 100, receipt: 'r', notes: {} }),
    ).rejects.toThrow(GatewayUnreachable);
    await expect(at(429).fetchPayment('pay_A')).rejects.toThrow(GatewayUnreachable);
    await expect(
      at(422).createOrder({ amountMinor: 100, receipt: 'r', notes: {} }),
    ).rejects.toThrow(GatewayRefused);
    const offline = razorpayGateway(credentials, (async () => {
      throw new TypeError('network down');
    }) as typeof fetch);
    await expect(offline.checkCredentials()).rejects.toThrow(GatewayUnreachable);
  });

  it('an unknown payment status is treated as failed', async () => {
    const { fetcher } = fakeFetch(() =>
      json(200, {
        id: 'pay_X',
        order_id: null,
        status: 'something_new',
        amount: 1,
        currency: 'INR',
      }),
    );
    expect((await razorpayGateway(credentials, fetcher).fetchPayment('pay_X'))?.status).toBe(
      'failed',
    );
  });
});
