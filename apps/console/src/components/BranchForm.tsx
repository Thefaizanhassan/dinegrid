import {
  createBranchSchema,
  INDIAN_STATES,
  updateBranchSchema,
  type BranchDto,
} from '@dinegrid/shared';
import { useId, useRef, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { useSubmit } from '../lib/forms';
import { Alert, SelectField, TextField } from './ui';
import { useUnsavedWork } from '../lib/unsaved';
import { Dialog } from './Dialog';

const STATE_OPTIONS = [['', 'Choose a state'] as const, ...INDIAN_STATES] as const;

function initial(branch?: BranchDto) {
  return {
    name: branch?.name ?? '',
    code: branch?.code ?? '',
    addressLine1: branch?.addressLine1 ?? '',
    addressLine2: branch?.addressLine2 ?? '',
    city: branch?.city ?? '',
    stateCode: branch?.stateCode ?? '',
    postalCode: branch?.postalCode ?? '',
    phone: branch?.phone ?? '',
    gstin: branch?.gstin ?? '',
  };
}

/** Create (no `branch`) or edit an outlet. Empty optional fields are sent as "not set". */
export function BranchForm({
  branch,
  onSaved,
  onCancel,
}: {
  branch?: BranchDto;
  onSaved: (branch: BranchDto) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState(() => initial(branch));
  const start = useRef(values);
  const formId = useId();
  useUnsavedWork(values !== start.current);
  const { busy, errors, message, submit } = useSubmit();
  const set = (key: keyof typeof values) => (e: { target: { value: string } }) =>
    setValues({ ...values, [key]: e.target.value });

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const blank = (v: string) => (v.trim() === '' ? (branch ? null : undefined) : v);
    const body = {
      ...values,
      phone: blank(values.phone),
      gstin: blank(values.gstin),
      addressLine2: blank(values.addressLine2),
    };
    if (branch) {
      await submit(updateBranchSchema, body, async (input) => {
        const res = await api.patch<{ branch: BranchDto }>(`/tenant/branches/${branch.id}`, input);
        onSaved(res.branch);
      });
    } else {
      await submit(createBranchSchema, body, async (input) => {
        const res = await api.post<{ branch: BranchDto }>('/tenant/branches', input);
        onSaved(res.branch);
      });
    }
  }

  return (
    <Dialog
      title={branch ? `Edit ${branch.name}` : 'New outlet'}
      size="large"
      dirty={values !== start.current}
      onClose={onCancel}
      footer={
        <>
          <button type="button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form={formId} className="primary" disabled={busy}>
            {busy ? 'Saving…' : branch ? 'Save changes' : 'Create outlet'}
          </button>
        </>
      }
    >
      <form id={formId} className="form-grid" onSubmit={onSubmit} noValidate>
        <Alert>{message}</Alert>
        <TextField
          label="Outlet name"
          value={values.name}
          error={errors.name}
          onChange={set('name')}
        />
        <TextField
          label="Outlet code"
          value={values.code}
          error={errors.code}
          hint="Short code such as BLR-01"
          onChange={set('code')}
        />
        <TextField
          label="Address"
          value={values.addressLine1}
          error={errors.addressLine1}
          onChange={set('addressLine1')}
        />
        <TextField
          label="Address line 2 (optional)"
          value={values.addressLine2}
          error={errors.addressLine2}
          onChange={set('addressLine2')}
        />
        <TextField label="City" value={values.city} error={errors.city} onChange={set('city')} />
        <SelectField
          label="State"
          value={values.stateCode}
          error={errors.stateCode}
          options={STATE_OPTIONS}
          onChange={set('stateCode')}
        />
        <TextField
          label="PIN code"
          inputMode="numeric"
          value={values.postalCode}
          error={errors.postalCode}
          onChange={set('postalCode')}
        />
        <TextField
          label="Phone (optional)"
          type="tel"
          placeholder="+919876543210"
          value={values.phone}
          error={errors.phone}
          onChange={set('phone')}
        />
        <TextField
          label="GSTIN (optional)"
          value={values.gstin}
          error={errors.gstin}
          onChange={set('gstin')}
        />
      </form>
    </Dialog>
  );
}
