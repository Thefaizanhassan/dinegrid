import {
  createCustomerSchema,
  lookupCustomerSchema,
  offerSchema,
  type BillCustomerDto,
  type OfferQuoteDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { api } from '../lib/api';
import { formatInr } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { Alert, TextField } from './ui';

export type OfferForm = {
  customer: BillCustomerDto | null;
  code: string;
  points: string;
  /** The server's answer, and what the items came to when it gave it. */
  quote: OfferQuoteDto | null;
  quotedFor: number;
};
export const EMPTY_OFFER: OfferForm = {
  customer: null,
  code: '',
  points: '',
  quote: null,
  quotedFor: 0,
};

/** Something was typed that the bill below does not have yet: it must be applied first. */
export function offerPending(form: OfferForm, subtotalMinor: number): boolean {
  const asked = form.code.trim() !== '' || form.points.trim() !== '';
  return asked && (form.quote === null || form.quotedFor !== subtotalMinor);
}

/**
 * The customer on the bill, with a coupon and points (Tasks 6.2 and 6.3, D-238). The guests
 * of the table who verified their number are one tap away; anyone else is found or added by
 * phone. The server works out what comes off; nothing is used until the bill is issued.
 */
export function BillOffers({
  sessionId,
  subtotalMinor,
  guests,
  form,
  onChange,
  discounted,
  disabled,
}: {
  sessionId: string;
  subtotalMinor: number;
  guests: BillCustomerDto[];
  form: OfferForm;
  onChange: (next: OfferForm) => void;
  /** Staff gave their own discount: no coupon or points besides it. */
  discounted: boolean;
  disabled: boolean;
}) {
  const { customer } = form;
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [unknown, setUnknown] = useState(false);
  const find = useSubmit();
  const offer = useSubmit();

  const choose = (next: BillCustomerDto | null) => {
    onChange({ ...EMPTY_OFFER, code: form.code, customer: next });
    setPhone('');
    setName('');
    setUnknown(false);
    offer.setMessage(null);
  };

  async function lookUp() {
    setUnknown(false);
    const res = await find.submit(lookupCustomerSchema, { phone }, (body) =>
      api.post<{ customer: BillCustomerDto | null }>('/tenant/customers/lookup', body),
    );
    if (res?.customer) choose(res.customer);
    else if (res) setUnknown(true);
  }

  async function add() {
    const res = await find.submit(createCustomerSchema, { phone, name }, (body) =>
      api.post<{ customer: BillCustomerDto }>('/tenant/customers', body),
    );
    if (res) choose(res.customer);
  }

  async function apply() {
    const points = form.points.trim();
    const body = {
      customerId: customer?.id ?? null,
      couponCode: form.code.trim() === '' ? null : form.code,
      redeemPoints: points === '' ? 0 : Number(points),
    };
    const res = await offer.submit(offerSchema, body, (input) =>
      api.post<{ offer: OfferQuoteDto }>(`/tenant/dining-sessions/${sessionId}/offer`, input),
    );
    onChange({ ...form, quote: res?.offer ?? null, quotedFor: subtotalMinor });
  }

  const busy = disabled || find.busy || offer.busy;
  const pending = offerPending(form, subtotalMinor);
  return (
    <fieldset className="bill-card__discount bill-offers" disabled={busy}>
      <legend>Customer and offers</legend>
      {customer ? (
        <p className="bill-offers__who">
          <span>
            <strong>{customer.name ?? 'Customer'}</strong> {customer.phoneMasked}
            <span className="small muted">
              {' · '}
              {customer.visits} {customer.visits === 1 ? 'visit' : 'visits'} · {customer.points}{' '}
              points{customer.tier ? ` · ${customer.tier}` : ''}
            </span>
          </span>
          <button type="button" className="small" onClick={() => choose(null)}>
            Take off
          </button>
        </p>
      ) : (
        <>
          {guests.length > 0 ? (
            <div className="actions" role="group" aria-label="Guests at this table">
              {guests.map((g) => (
                <button key={g.id} type="button" onClick={() => choose(g)}>
                  {g.name ?? 'Guest'} {g.phoneMasked}
                </button>
              ))}
            </div>
          ) : null}
          <div className="inline-form">
            <TextField
              label="Customer’s mobile number"
              inputMode="tel"
              autoComplete="off"
              value={phone}
              error={find.errors.phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setUnknown(false);
              }}
            />
            <button type="button" disabled={phone.trim() === ''} onClick={() => void lookUp()}>
              Find
            </button>
          </div>
          {unknown ? (
            <div className="inline-form">
              <TextField
                label="New customer’s name (optional)"
                autoComplete="off"
                value={name}
                error={find.errors.name}
                onChange={(e) => setName(e.target.value)}
              />
              <button type="button" onClick={() => void add()}>
                Add customer
              </button>
            </div>
          ) : null}
          {find.message ? <Alert>{find.message}</Alert> : null}
        </>
      )}
      {discounted ? (
        <p className="small muted">
          A coupon or points cannot join the discount above. Set the discount to None to use them.
        </p>
      ) : (
        <div className="inline-form">
          <TextField
            label="Coupon code"
            autoComplete="off"
            autoCapitalize="characters"
            value={form.code}
            error={offer.errors.couponCode}
            onChange={(e) => onChange({ ...form, code: e.target.value, quote: null })}
          />
          {customer && customer.points > 0 ? (
            <TextField
              label="Points to use"
              inputMode="numeric"
              value={form.points}
              error={offer.errors.redeemPoints}
              hint={
                form.quote
                  ? `Up to ${form.quote.maxPoints} on this bill, each worth ${formatInr(form.quote.pointValueMinor)}`
                  : `Has ${customer.points}`
              }
              onChange={(e) => onChange({ ...form, points: e.target.value, quote: null })}
            />
          ) : null}
          <button type="button" disabled={!pending} onClick={() => void apply()}>
            Apply
          </button>
        </div>
      )}
      {offer.message ? <Alert>{offer.message}</Alert> : null}
      {!discounted && form.quote && !pending && form.quote.discountMinor > 0 ? (
        <Alert kind="success">{formatInr(form.quote.discountMinor)} comes off this bill.</Alert>
      ) : null}
    </fieldset>
  );
}
