import type { BillDto, OnlineCheckoutDto } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { billStatusText, checkoutOptions, confirmBody, paymentsText, refundsText } from './bills';

function bill(over: Partial<BillDto>): BillDto {
  return {
    id: 'b1',
    status: 'issued',
    paidMinor: 0,
    creditedMinor: 0,
    refundedMinor: 0,
    dueMinor: 133_100,
    payments: [],
    refunds: [],
    unappliedOnline: [],
    ...over,
  } as BillDto;
}

describe('a guest’s bill', () => {
  it('says what is due and what was paid', () => {
    expect(billStatusText(bill({}))).toBe('₹1,331 due');
    expect(billStatusText(bill({ paidMinor: 20_000, dueMinor: 113_100 }))).toBe(
      '₹200 paid · ₹1,131 due',
    );
    expect(billStatusText(bill({ status: 'paid', paidMinor: 133_100, dueMinor: 0 }))).toBe('Paid');
  });

  it('says when amounts were taken off, refunded, or the bill cancelled (Task 4.7)', () => {
    expect(billStatusText(bill({ creditedMinor: 10_000, dueMinor: 123_100 }))).toBe(
      '₹1,231 due · ₹100 taken off',
    );
    expect(
      billStatusText(
        bill({
          status: 'paid',
          paidMinor: 133_100,
          refundedMinor: 10_000,
          creditedMinor: 10_000,
          dueMinor: 0,
        }),
      ),
    ).toBe('Paid · ₹100 taken off');
    expect(billStatusText(bill({ status: 'cancelled', creditedMinor: 133_100, dueMinor: 0 }))).toBe(
      'Cancelled · nothing to pay',
    );
    expect(refundsText(bill({}))).toBeNull();
    const refunds = [
      { method: 'online', amountMinor: 5_000, status: 'processed' },
      { method: 'cash', amountMinor: 2_000, status: 'processed' },
      { method: 'online', amountMinor: 1_000, status: 'failed' },
    ] as BillDto['refunds'];
    const unappliedOnline = [
      { refund: { method: 'online', amountMinor: 133_100, status: 'pending' } },
    ] as BillDto['unappliedOnline'];
    expect(refundsText(bill({ refunds, unappliedOnline }))).toBe(
      '₹50 refunded to your account · ₹20 refunded (Cash) · ₹1,331 being refunded to your account',
    );
  });

  it('lists payments by kind and amount only', () => {
    expect(paymentsText(bill({}))).toBeNull();
    const payments = [
      { method: 'cash', amountMinor: 20_000 },
      { method: 'online', amountMinor: 113_100 },
    ] as BillDto['payments'];
    expect(paymentsText(bill({ payments }))).toBe('Cash ₹200 · Online ₹1,131');
  });
});

describe('Razorpay Checkout', () => {
  const checkout: OnlineCheckoutDto = {
    provider: 'razorpay',
    attemptId: 'a1',
    keyId: 'rzp_test_Abcdefgh1234',
    providerOrderId: 'order_N1',
    amountMinor: 113_100,
    currency: 'INR',
    restaurantName: 'Spice Route',
    description: 'Bill BLR01/2026-27/000001 · Table T1',
  };

  it('opens with the order the server created and the public Key Id only', () => {
    const onSuccess = () => {};
    const onDismiss = () => {};
    const options = checkoutOptions(checkout, '#b5432a', { onSuccess, onDismiss });
    expect(options).toEqual({
      key: 'rzp_test_Abcdefgh1234',
      order_id: 'order_N1',
      amount: 113_100,
      currency: 'INR',
      name: 'Spice Route',
      description: 'Bill BLR01/2026-27/000001 · Table T1',
      theme: { color: '#b5432a' },
      handler: onSuccess,
      modal: { ondismiss: onDismiss },
    });
  });

  it('passes what Checkout returns to the server to check', () => {
    expect(
      confirmBody({
        razorpay_payment_id: 'pay_P1',
        razorpay_order_id: 'order_N1',
        razorpay_signature: 'f'.repeat(64),
      }),
    ).toEqual({
      providerPaymentId: 'pay_P1',
      providerOrderId: 'order_N1',
      signature: 'f'.repeat(64),
    });
  });
});
