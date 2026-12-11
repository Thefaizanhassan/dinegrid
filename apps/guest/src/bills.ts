import {
  PAYMENT_METHOD_LABELS,
  type BillDto,
  type ConfirmOnlinePaymentInput,
  type OnlineCheckoutDto,
} from '@dinegrid/shared';
import { formatInr } from './menu';

/**
 * The bills of the guest's sitting and paying them online (Task 4.5). The phone only opens
 * Razorpay Checkout with the order the server created; the server checks the payment with
 * Razorpay before it counts. Nothing here decides that a bill is paid.
 */

export const CHECKOUT_SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';

/** "Paid", "₹200 paid · ₹1,131 due", "₹1,331 due". */
export function billStatusText(bill: BillDto): string {
  if (bill.status === 'paid' || bill.dueMinor === 0) return 'Paid';
  return bill.paidMinor > 0
    ? `${formatInr(bill.paidMinor)} paid · ${formatInr(bill.dueMinor)} due`
    : `${formatInr(bill.dueMinor)} due`;
}

/** "Cash", "Online" for each payment a guest sees (no references or staff names). */
export function paymentsText(bill: BillDto): string | null {
  if (bill.payments.length === 0) return null;
  return bill.payments
    .map((p) => `${PAYMENT_METHOD_LABELS[p.method]} ${formatInr(p.amountMinor)}`)
    .join(' · ');
}

/** What Razorpay Checkout's handler hands back on success. */
export type CheckoutSuccess = {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
};

export function confirmBody(response: CheckoutSuccess): ConfirmOnlinePaymentInput {
  return {
    providerPaymentId: response.razorpay_payment_id,
    providerOrderId: response.razorpay_order_id,
    signature: response.razorpay_signature,
  };
}

export type CheckoutHandlers = {
  onSuccess: (response: CheckoutSuccess) => void;
  onDismiss: () => void;
};

/** Options for `new Razorpay(…)`: the order the server created, nothing chosen by the phone. */
export function checkoutOptions(
  checkout: OnlineCheckoutDto,
  themeColor: string,
  handlers: CheckoutHandlers,
) {
  return {
    key: checkout.keyId,
    order_id: checkout.providerOrderId,
    amount: checkout.amountMinor,
    currency: checkout.currency,
    name: checkout.restaurantName,
    description: checkout.description,
    theme: { color: themeColor },
    handler: handlers.onSuccess,
    modal: { ondismiss: handlers.onDismiss },
  };
}

type RazorpayInstance = {
  open: () => void;
  on: (event: 'payment.failed', handler: (response: unknown) => void) => void;
};
type RazorpayConstructor = new (options: ReturnType<typeof checkoutOptions>) => RazorpayInstance;

let loading: Promise<RazorpayConstructor> | null = null;

/** Loads Razorpay Checkout once, when a guest first presses Pay. */
export function loadCheckout(): Promise<RazorpayConstructor> {
  const existing = (window as { Razorpay?: RazorpayConstructor }).Razorpay;
  if (existing) return Promise.resolve(existing);
  loading ??= new Promise<RazorpayConstructor>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = CHECKOUT_SCRIPT;
    script.async = true;
    script.onload = () => {
      const loaded = (window as { Razorpay?: RazorpayConstructor }).Razorpay;
      if (loaded) resolve(loaded);
      else reject(new Error('Razorpay did not load'));
    };
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error('Could not open the payment page. Check your connection and try again.'));
    };
    document.head.append(script);
  });
  return loading;
}
