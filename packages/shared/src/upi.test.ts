import { describe, expect, it } from 'vitest';
import { orderCustomerSchema } from './orders';
import { maskUpiId, upiIdSchema, upiPayeeNameSchema, upiPaymentUri } from './upi';

describe('upiPaymentUri', () => {
  const base = {
    upiId: 'masala.house@okaxis',
    payeeName: 'Masala & Sons House',
    amountMinor: 104_005,
    reference: 'abc123',
    note: 'Bill BLR01-7',
  };
  it('carries the payee, the exact amount in rupees and the bill', () => {
    const uri = upiPaymentUri(base);
    expect(uri).toBe(
      'upi://pay?pa=masala.house@okaxis&pn=Masala%20%26%20Sons%20House&tr=abc123&tn=Bill%20BLR01-7&am=1040.05&cu=INR',
    );
    // A scanner reads back exactly what was put in.
    const read = new Map(
      (uri.split('?')[1] ?? '').split('&').map((f) => {
        const [k = '', v = ''] = f.split('=');
        return [k, decodeURIComponent(v)];
      }),
    );
    expect(read.get('pn')).toBe(base.payeeName);
    expect(read.get('am')).toBe('1040.05');
    // The amount must stay fixed: a minimum amount would let the payer change it.
    expect(read.has('mam')).toBe(false);
  });
  it('writes small amounts with two decimals', () => {
    expect(upiPaymentUri({ ...base, amountMinor: 5 })).toContain('&am=0.05&');
    expect(upiPaymentUri({ ...base, amountMinor: 10_000 })).toContain('&am=100.00&');
  });
});

describe('UPI settings', () => {
  it('accept a UPI ID, or none', () => {
    expect(upiIdSchema.parse(' masala@okaxis ')).toBe('masala@okaxis');
    expect(upiIdSchema.parse('9876543210@ybl')).toBe('9876543210@ybl');
    expect(upiIdSchema.parse('')).toBeNull();
    for (const bad of ['masala', 'masala@', '@okaxis', 'a b@okaxis', 'x@y&am=1', 'a@b@c']) {
      expect(upiIdSchema.safeParse(bad).success).toBe(false);
    }
    expect(upiPayeeNameSchema.parse('  ')).toBeNull();
  });
  it('are masked for the activity log', () => {
    expect(maskUpiId('masala.house@okaxis')).toBe('ma•••@okaxis');
  });
});

describe('orderCustomerSchema', () => {
  const read = (name: string | null, phone: string | null) =>
    orderCustomerSchema.safeParse({ name, phone });
  it('takes a name, a mobile number or both, and says what is wrong in words', () => {
    expect(read(' Asha ', '').data).toEqual({ name: 'Asha', phone: null });
    expect(read('', '98765 43210').data).toEqual({ name: null, phone: '+919876543210' });
    expect(read('', ' ').error?.issues[0]?.message).toBe('Enter a name or a mobile number');
    expect(read('Asha', '12345').error?.issues[0]).toMatchObject({
      path: ['phone'],
      message: 'Enter a 10-digit Indian mobile number',
    });
  });
});
