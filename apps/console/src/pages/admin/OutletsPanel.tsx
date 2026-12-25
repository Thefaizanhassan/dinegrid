import {
  deleteOutletSchema,
  type PlatformOutletDto,
  type PlatformTenantDetailDto,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Alert, StatusBadge, TextField } from '../../components/ui';
import { api } from '../../lib/api';
import { useSubmit } from '../../lib/forms';

type Message = { kind: 'error' | 'success'; text: string };

/** A restaurant's outlets, each of which a Super Admin can delete for good (D-251). */
export function OutletsPanel({
  tenant,
  onChanged,
}: {
  tenant: PlatformTenantDetailDto;
  onChanged: (message: Message) => void;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  if (tenant.outlets.length === 0) return null;
  return (
    <section className="card growth-section" aria-labelledby="outlets-title">
      <h2 id="outlets-title">Outlets</h2>
      <ul className="members">
        {tenant.outlets.map((o) => (
          <li key={o.id}>
            <span>
              <strong>{o.name}</strong>{' '}
              <span className="small muted">
                {o.code} · {o.city}
              </span>{' '}
              {o.deleting ? (
                <span className="small">Deletion not finished</span>
              ) : o.status !== 'active' ? (
                <StatusBadge status={o.status} />
              ) : null}
            </span>
            {tenant.status !== 'closed' && chosen !== o.id ? (
              <button
                type="button"
                className="small quiet-danger"
                aria-label={`${o.deleting ? 'Finish deleting' : 'Delete'} outlet ${o.name}`}
                onClick={() => setChosen(o.id)}
              >
                {o.deleting ? 'Finish deleting' : 'Delete outlet'}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {tenant.outlets
        .filter((o) => o.id === chosen && tenant.status !== 'closed')
        .map((o) => (
          <DeleteOutletForm
            key={o.id}
            tenant={tenant}
            outlet={o}
            onCancel={() => setChosen(null)}
            onDone={(deleted) => {
              if (deleted) setChosen(null);
              onChanged(
                deleted
                  ? { kind: 'success', text: `The outlet ${o.name} and all its data are deleted.` }
                  : {
                      kind: 'error',
                      text: `${o.name} has more data than one step can delete. Confirm once more to carry on.`,
                    },
              );
            }}
          />
        ))}
    </section>
  );
}

function DeleteOutletForm({
  tenant,
  outlet,
  onCancel,
  onDone,
}: {
  tenant: PlatformTenantDetailDto;
  outlet: PlatformOutletDto;
  onCancel: () => void;
  onDone: (deleted: boolean) => void;
}) {
  const [values, setValues] = useState({ code: '', reason: '' });
  const { busy, errors, message, submit } = useSubmit();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await submit(deleteOutletSchema, values, async (input) => {
      const res = await api.post<{ deleted: boolean }>(
        `/platform/tenants/${tenant.id}/branches/${outlet.id}/delete`,
        input,
      );
      onDone(res.deleted);
    });
  }

  return (
    <form
      className="panel suspend-box"
      onSubmit={onSubmit}
      noValidate
      aria-labelledby="delete-outlet-heading"
    >
      <h3 id="delete-outlet-heading">Delete the outlet {outlet.name}</h3>
      <p>
        <strong>This cannot be undone.</strong> Its floors, tables, QR codes, orders, bills, tax
        invoices, payments, kitchen stations, stock, purchase orders, running costs, attendance,
        feedback and settings are deleted, and so are staff who work only here. Give the owner their
        bill records first if the law asks them to keep them.
      </p>
      <p className="small muted">
        Kept: {tenant.name}, its other outlets, the menu, and customers with their points. A new
        outlet with the code {outlet.code} would start its bill numbers at 1 again, so choose
        another code for it.
      </p>
      <Alert>{message}</Alert>
      <div className="form-grid">
        <TextField
          label="Type the outlet’s code to confirm"
          hint={`Shown beside the outlet’s name: ${outlet.code}`}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={values.code}
          error={errors.code}
          onChange={(e) => setValues({ ...values, code: e.target.value })}
        />
        <TextField
          label="Reason for deleting the outlet"
          maxLength={500}
          value={values.reason}
          error={errors.reason}
          onChange={(e) => setValues({ ...values, reason: e.target.value })}
        />
      </div>
      <div className="actions">
        <button
          type="submit"
          className="danger"
          disabled={busy || values.code.trim().toUpperCase() !== outlet.code}
        >
          {busy ? 'Deleting…' : 'Delete outlet for good'}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
