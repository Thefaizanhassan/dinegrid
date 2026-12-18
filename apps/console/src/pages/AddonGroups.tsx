import {
  createAddonGroupSchema,
  FOOD_TYPES,
  OPTIONS_PER_ADDON_GROUP_MAX,
  updateAddonGroupSchema,
  type AddonGroupDto,
  type FoodType,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { FoodMark } from '../components/FoodMark';
import { Alert, Loading, PageHeader, SelectField, StatusBadge, TextField } from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatInr, inputToMinor, minorToInput } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { FOOD_TYPE_LABELS, move, selectionRule } from '../lib/menu';
import { loadCatalogue, useMenuEditor } from './Menu';

type OptionRow = { key: number; id?: string; name: string; price: string; foodType: FoodType };
type FormValues = { name: string; min: string; max: string; options: OptionRow[] };
type Message = { kind: 'error' | 'success'; text: string } | null;

let rowKey = 0;
const nextKey = () => ++rowKey;
const blankOption = (): OptionRow => ({ key: nextKey(), name: '', price: '0', foodType: 'veg' });

function toForm(group: AddonGroupDto | null): FormValues {
  if (!group) return { name: '', min: '0', max: '1', options: [blankOption()] };
  return {
    name: group.name,
    min: String(group.minSelect),
    max: String(group.maxSelect),
    options: group.options.map((o) => ({
      key: nextKey(),
      id: o.id,
      name: o.name,
      price: minorToInput(o.priceMinor),
      foodType: o.foodType,
    })),
  };
}

/** Text → numbers; unreadable ones become NaN so the shared schema names the field. */
function wholeNumber(value: string): number {
  return /^\d{1,3}$/.test(value.trim()) ? Number(value) : Number.NaN;
}

function toInput(values: FormValues) {
  return {
    name: values.name,
    minSelect: wholeNumber(values.min),
    maxSelect: wholeNumber(values.max),
    options: values.options.map((o) => ({
      ...(o.id ? { id: o.id } : {}),
      name: o.name,
      priceMinor: inputToMinor(o.price) ?? Number.NaN,
      foodType: o.foodType,
    })),
  };
}

/** Add-on groups (Extra toppings, Choice of bread …) that items can offer (Task 2.5). */
export function AddonGroupsPage() {
  const { canEdit } = useMenuEditor();
  const menu = useLoad(loadCatalogue, []);
  // null: no form open; 'new': adding; otherwise the group being edited.
  const [editing, setEditing] = useState<AddonGroupDto | 'new' | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  const groups = menu.data?.addonGroups ?? [];
  const usedBy = (id: string) =>
    menu.data?.items.filter((i) => i.status === 'active' && i.addonGroupIds.includes(id)).length ??
    0;

  function done(text: string) {
    setEditing(null);
    setMessage({ kind: 'success', text });
    menu.reload();
  }

  async function setArchived(group: AddonGroupDto, archive: boolean) {
    if (
      archive &&
      !window.confirm(`Archive ${group.name}? Items that offer it will stop offering it.`)
    ) {
      return;
    }
    setBusy(true);
    try {
      await api.post(`/tenant/menu/addon-groups/${group.id}/${archive ? 'archive' : 'restore'}`);
      done(`${group.name} ${archive ? 'archived' : 'restored'}.`);
    } catch (error) {
      setMessage({ kind: 'error', text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Add-on groups">
        {canEdit && editing === null ? (
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            Add group
          </button>
        ) : null}
        <Link className="button" to="/menu">
          Back to the menu
        </Link>
      </PageHeader>
      <p className="muted">
        A group is a set of choices a guest can add to an item, such as Extra toppings or Choice of
        bread. Link groups to items on each item&apos;s page.
      </p>
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {editing !== null ? (
        <GroupForm
          key={editing === 'new' ? 'new' : `${editing.id}:${editing.version}`}
          group={editing === 'new' ? null : editing}
          onSaved={done}
          onCancel={() => setEditing(null)}
          onReload={() => {
            setEditing(null);
            menu.reload();
          }}
        />
      ) : null}
      {menu.loading ? <Loading /> : null}
      {menu.error ? <Alert>{menu.error}</Alert> : null}
      {menu.data && groups.length === 0 ? <p className="empty">No add-on groups yet.</p> : null}
      {groups.length > 0 ? (
        <table className="table table--stack">
          <thead>
            <tr>
              <th>Group</th>
              <th>Choice</th>
              <th>Options</th>
              <th>Used by</th>
              <th>Status</th>
              {canEdit ? <th aria-label="Actions" /> : null}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.id}>
                <td>
                  <strong>{g.name}</strong>
                </td>
                <td className="small">{selectionRule(g.minSelect, g.maxSelect)}</td>
                <td className="small">
                  <ul className="plain option-list">
                    {g.options.map((o) => (
                      <li key={o.id}>
                        <FoodMark type={o.foodType} /> {o.name}{' '}
                        <span className="muted nowrap">
                          {o.priceMinor === 0 ? 'free' : `+${formatInr(o.priceMinor)}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </td>
                <td className="small">
                  {usedBy(g.id)} {usedBy(g.id) === 1 ? 'item' : 'items'}
                </td>
                <td>
                  <StatusBadge status={g.status} />
                </td>
                {canEdit ? (
                  <td className="row-actions">
                    {g.status === 'active' ? (
                      <>
                        <button
                          type="button"
                          aria-label={`Edit group ${g.name}`}
                          disabled={busy}
                          onClick={() => {
                            setMessage(null);
                            setEditing(g);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          className="quiet-danger"
                          type="button"
                          aria-label={`Archive group ${g.name}`}
                          disabled={busy}
                          onClick={() => void setArchived(g, true)}
                        >
                          Archive
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Restore group ${g.name}`}
                        disabled={busy}
                        onClick={() => void setArchived(g, false)}
                      >
                        Restore
                      </button>
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}

function GroupForm({
  group,
  onSaved,
  onCancel,
  onReload,
}: {
  group: AddonGroupDto | null;
  onSaved: (text: string) => void;
  onCancel: () => void;
  onReload: () => void;
}) {
  const [values, setValues] = useState(() => toForm(group));
  const [conflict, setConflict] = useState(false);
  const { busy, errors, message, submit } = useSubmit();
  const setOption = (i: number, patch: Partial<OptionRow>) =>
    setValues({
      ...values,
      options: values.options.map((o, j) => (j === i ? { ...o, ...patch } : o)),
    });

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setConflict(false);
    const input = toInput(values);
    const saved = group
      ? await submit(updateAddonGroupSchema, { version: group.version, ...input }, (body) =>
          api
            .put<{ addonGroup: AddonGroupDto }>(`/tenant/menu/addon-groups/${group.id}`, body)
            .catch((e: unknown) => {
              if (e instanceof ApiError && e.code === 'CONFLICT') setConflict(true);
              throw e;
            }),
        )
      : await submit(createAddonGroupSchema, input, (body) =>
          api.post<{ addonGroup: AddonGroupDto }>('/tenant/menu/addon-groups', body),
        );
    if (saved) onSaved(`${saved.addonGroup.name} ${group ? 'saved' : 'added'}.`);
  }

  return (
    <form className="panel" onSubmit={onSubmit} noValidate>
      <h2>{group ? `Edit ${group.name}` : 'New add-on group'}</h2>
      <Alert>{message}</Alert>
      {conflict ? (
        <button type="button" onClick={onReload}>
          Load the latest version
        </button>
      ) : null}
      <fieldset disabled={busy}>
        <div className="form-grid">
          <TextField
            label="Group name"
            hint="e.g. Extra toppings"
            maxLength={60}
            value={values.name}
            error={errors.name}
            onChange={(e) => setValues({ ...values, name: e.target.value })}
          />
          <TextField
            label="Fewest choices"
            hint="0 makes the group optional"
            inputMode="numeric"
            value={values.min}
            error={errors.minSelect}
            onChange={(e) => setValues({ ...values, min: e.target.value })}
          />
          <TextField
            label="Most choices"
            inputMode="numeric"
            value={values.max}
            error={errors.maxSelect}
            onChange={(e) => setValues({ ...values, max: e.target.value })}
          />
        </div>
        <h3>Options</h3>
        {errors.options ? <Alert>{errors.options}</Alert> : null}
        <ol className="plain variant-list">
          {values.options.map((o, i) => (
            <li key={o.key} className="variant-row">
              <TextField
                label={`Option ${i + 1} name`}
                maxLength={60}
                value={o.name}
                error={errors[`options.${i}.name`]}
                onChange={(e) => setOption(i, { name: e.target.value })}
              />
              <TextField
                label={`Option ${i + 1} price (₹)`}
                inputMode="decimal"
                hint="0 for free"
                value={o.price}
                error={errors[`options.${i}.priceMinor`]}
                onChange={(e) => setOption(i, { price: e.target.value })}
              />
              <SelectField
                label={`Option ${i + 1} food type`}
                value={o.foodType}
                options={FOOD_TYPES.map((t) => [t, FOOD_TYPE_LABELS[t]] as const)}
                onChange={(e) => setOption(i, { foodType: e.target.value as FoodType })}
              />
              {values.options.length > 1 ? (
                <span className="row-actions">
                  <button
                    type="button"
                    aria-label={`Move option ${i + 1} up`}
                    disabled={i === 0}
                    onClick={() => setValues({ ...values, options: move(values.options, i, -1) })}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`Move option ${i + 1} down`}
                    disabled={i === values.options.length - 1}
                    onClick={() => setValues({ ...values, options: move(values.options, i, 1) })}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove option ${i + 1}`}
                    onClick={() =>
                      setValues({ ...values, options: values.options.filter((_, j) => j !== i) })
                    }
                  >
                    Remove
                  </button>
                </span>
              ) : null}
            </li>
          ))}
        </ol>
        {values.options.length < OPTIONS_PER_ADDON_GROUP_MAX ? (
          <button
            type="button"
            onClick={() => setValues({ ...values, options: [...values.options, blankOption()] })}
          >
            Add another option
          </button>
        ) : null}
        <div className="actions">
          <button type="submit" className="primary">
            {busy ? 'Saving…' : group ? 'Save group' : 'Add group'}
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}
