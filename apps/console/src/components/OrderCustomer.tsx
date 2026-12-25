import {
  GUEST_NAME_MAX_LENGTH,
  lookupCustomerSchema,
  normalizeIndianMobile,
  type TableCustomerDto,
} from '@dinegrid/shared';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import type { FieldErrors } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import type { CustomerForm } from '../lib/pos';
import { TextField } from './ui';

/**
 * Who the order is for (D-247), the same for the counter and for waiters: a name and a
 * mobile number, both optional. A number the restaurant already knows brings the name back.
 * What the table was given with an earlier order stays unless something is typed here.
 */
export function OrderCustomer({
  tableId,
  version,
  form,
  errors,
  onChange,
}: {
  tableId: string | null;
  /** Changes when an order was sent, to read the table's customer again. */
  version: number;
  form: CustomerForm;
  errors: FieldErrors;
  onChange: (update: (form: CustomerForm) => CustomerForm) => void;
}) {
  const current = useLoad(
    async (signal) =>
      tableId
        ? (
            await api.get<{ customer: TableCustomerDto | null }>(
              `/tenant/tables/${tableId}/customer`,
              signal,
            )
          ).customer
        : null,
    [tableId, version],
  );
  const phone = normalizeIndianMobile(form.phone);
  const [found, setFound] = useState<{ phone: string; name: string | null } | null>(null);

  // The name filled in from the number, taken out again when the number changes.
  const filled = useRef<string | null>(null);
  const name = useRef(form.name);
  const update = useRef(onChange);
  useEffect(() => {
    name.current = form.name;
    update.current = onChange;
  });

  useEffect(() => {
    if (filled.current !== null && filled.current === name.current) {
      name.current = '';
      update.current((f) => ({ ...f, name: '' }));
    }
    filled.current = null;
    if (!phone) return;
    const abort = new AbortController();
    const body = lookupCustomerSchema.parse({ phone });
    // Finding nobody, or not being able to ask, never stops the order: the name can be typed.
    api
      .post<{ customer: { name: string | null } | null }>('/tenant/orders/customer-lookup', body)
      .then(({ customer }) => {
        if (abort.signal.aborted) return;
        setFound(customer ? { phone, name: customer.name } : null);
        const known = customer?.name;
        if (known && name.current.trim() === '') {
          filled.current = known;
          update.current((f) => ({ ...f, name: known }));
        }
      })
      .catch(() => undefined);
    return () => abort.abort();
  }, [phone]);
  const known = found && found.phone === phone ? found : null;
  const other = known?.name && form.name.trim() !== known.name ? known.name : null;

  const at = current.data;
  return (
    <fieldset className="pos__customer">
      <legend>Customer (optional)</legend>
      {at ? (
        <p className="small muted">
          This table is for {[at.name, at.phoneMasked].filter(Boolean).join(', ')}. Type below only
          to change it.
        </p>
      ) : null}
      <TextField
        label="Mobile number"
        type="tel"
        inputMode="tel"
        autoComplete="off"
        value={form.phone}
        error={errors['customer.phone']}
        onChange={(e) => {
          const phone = e.target.value;
          onChange((f) => ({ ...f, phone }));
        }}
      />
      <TextField
        label="Customer name"
        autoComplete="off"
        maxLength={GUEST_NAME_MAX_LENGTH}
        value={form.name}
        error={errors['customer.name']}
        hint="Printed on the bill"
        onChange={(e) => {
          const name = e.target.value;
          onChange((f) => ({ ...f, name }));
        }}
      />
      {known ? (
        <p className="small" role="status">
          {other ? (
            <>
              Known customer: <strong>{other}</strong>{' '}
              <button
                type="button"
                className="link"
                onClick={() => onChange((f) => ({ ...f, name: other }))}
              >
                Use this name
              </button>
            </>
          ) : (
            'Known customer.'
          )}
        </p>
      ) : null}
    </fieldset>
  );
}
