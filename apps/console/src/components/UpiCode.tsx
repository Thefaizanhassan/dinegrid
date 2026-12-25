import type { BillUpiDto } from '@dinegrid/shared';
import { formatInr } from '../lib/format';
import { QrCode } from './QrCode';

/**
 * The code that pays a bill from any UPI app (D-248): the payee and the exact amount due
 * are filled in. It tells nobody that it was paid, so staff still record the payment.
 */
export function UpiCode({ upi, size }: { upi: BillUpiDto; size: number }) {
  return (
    <figure className="upi-code">
      <QrCode value={upi.uri} label={`UPI code to pay ${formatInr(upi.amountMinor)}`} size={size} />
      <figcaption>
        <strong>Scan to pay {formatInr(upi.amountMinor)}</strong>
        <span>{upi.payeeName}</span>
        <span>{upi.upiId}</span>
      </figcaption>
    </figure>
  );
}
