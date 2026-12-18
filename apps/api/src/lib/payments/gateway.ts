/**
 * A payment gateway, as the server uses it (Task 4.5, D-195). The restaurant's own account
 * (D-016): every call is made with that restaurant's keys. Tests use a fake; production
 * uses `razorpayGateway`. Nothing here trusts the guest's phone: the server creates the
 * gateway order and asks the gateway for the payment itself.
 */

export type GatewayCredentials = { keyId: string; keySecret: string };

export type GatewayPaymentStatus = 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';

export type GatewayPayment = {
  id: string;
  orderId: string | null;
  status: GatewayPaymentStatus;
  amountMinor: number;
  currency: string;
  /** card, upi, netbanking, wallet…, as the gateway says. */
  method: string | null;
};

export type GatewayRefundStatus = 'pending' | 'processed' | 'failed';

export type GatewayRefund = {
  id: string;
  paymentId: string;
  amountMinor: number;
  status: GatewayRefundStatus;
  /** What we sent as `receipt`: our refund's id, so a retry finds a refund already made. */
  receipt: string | null;
};

export interface PaymentGateway {
  createOrder(input: {
    amountMinor: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<{ id: string; amountMinor: number }>;
  /** Null when the gateway knows no such payment. */
  fetchPayment(paymentId: string): Promise<GatewayPayment | null>;
  /** Captures an authorised payment (most accounts capture by themselves). */
  capturePayment(paymentId: string, amountMinor: number): Promise<GatewayPayment>;
  /** Refunds part or all of a captured payment to the guest (Task 4.7). */
  refundPayment(
    paymentId: string,
    input: { amountMinor: number; receipt: string; notes: Record<string, string> },
  ): Promise<GatewayRefund>;
  /** The refunds already made for a payment, to find one a lost answer left unrecorded. */
  listRefunds(paymentId: string): Promise<GatewayRefund[]>;
  /** Whether the gateway accepts the keys. */
  checkCredentials(): Promise<'ok' | 'rejected'>;
}

export type GatewayFactory = (credentials: GatewayCredentials) => PaymentGateway;

/** The gateway could not be reached, timed out or failed on its side. */
export class GatewayUnreachable extends Error {
  constructor(message = 'The payment gateway did not answer', options?: { cause?: unknown }) {
    super(message, options);
  }
}

/** The gateway refused the keys (wrong or revoked). */
export class GatewayRejected extends Error {
  constructor() {
    super('The payment gateway did not accept the keys');
  }
}

/** The gateway refused the request itself (e.g. an amount it does not allow). */
export class GatewayRefused extends Error {}
