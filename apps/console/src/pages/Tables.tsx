import {
  createFloorSchema,
  createTableSchema,
  updateFloorSchema,
  updateTableSchema,
  type FloorDto,
  type TableDto,
} from '@dinegrid/shared';
import { Fragment, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useOutlet } from '../components/OutletPicker';
import { QrCode } from '../components/QrCode';
import { QrDownloadButton } from '../components/QrDownloadButton';
import { Icon } from '../components/Icon';
import {
  Alert,
  FilterSelect,
  Loading,
  PageHeader,
  Section,
  SelectField,
  StatusBadge,
  TextField,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';

type Filter = 'active' | 'archived' | 'all';
type Message = { kind: 'error' | 'success'; text: string } | null;

/** Floors and tables of an outlet, each table with its QR code (Task 2.3). */
export function TablesPage() {
  const { can } = useSession();
  const canManage = can('table.manage');
  const { branch, picker } = useOutlet();
  const [filter, setFilter] = useState<Filter>('active');
  const [addingTable, setAddingTable] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  const floors = useLoad(
    (signal) =>
      branch
        ? api.get<{ floors: FloorDto[] }>(`/tenant/branches/${branch.id}/floors?status=all`, signal)
        : Promise.resolve({ floors: [] }),
    [branch?.id],
  );
  const tables = useLoad(
    (signal) =>
      branch
        ? api.get<{ tables: TableDto[] }>(
            `/tenant/branches/${branch.id}/tables?status=${filter}`,
            signal,
          )
        : Promise.resolve({ tables: [] }),
    [branch?.id, filter],
  );
  const reload = () => {
    floors.reload();
    tables.reload();
  };
  const done = (text: string) => {
    setMessage({ kind: 'success', text });
    reload();
  };
  const failed = (error: unknown) => setMessage({ kind: 'error', text: errorMessage(error) });

  const allFloors = floors.data?.floors ?? [];
  const activeFloors = allFloors.filter((f) => f.status === 'active');
  const floorName = new Map(allFloors.map((f) => [f.id, f.name]));
  const hasActiveTables = (tables.data?.tables ?? []).some((t) => t.status === 'active');

  return (
    <>
      <PageHeader title="Tables & QR codes">
        {branch && hasActiveTables ? (
          <Link className="button" to={`/tables/print?outlet=${branch.id}`}>
            Print QR codes
          </Link>
        ) : null}
      </PageHeader>
      {picker}
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {branch ? (
        <>
          <FloorsSection
            branchId={branch.id}
            floors={allFloors}
            loading={floors.loading}
            error={floors.error}
            canManage={canManage}
            onDone={done}
            onError={failed}
          />

          <div className="section__head section__head--bare">
            <h2>Tables</h2>
            <div className="section__actions">
              <FilterSelect
                label="Show tables"
                value={filter}
                options={[
                  ['active', 'Active'],
                  ['archived', 'Archived'],
                  ['all', 'All'],
                ]}
                onChange={(e) => setFilter(e.target.value as Filter)}
              />
              {canManage && activeFloors.length > 0 && !addingTable ? (
                <button
                  type="button"
                  className="primary small"
                  onClick={() => setAddingTable(true)}
                >
                  <Icon name="plus" /> Add table
                </button>
              ) : null}
            </div>
          </div>
          {canManage && activeFloors.length > 0 && addingTable ? (
            <AddTableForm
              branchId={branch.id}
              floors={activeFloors}
              onDone={done}
              onClose={() => setAddingTable(false)}
            />
          ) : null}
          {canManage && activeFloors.length === 0 && !floors.loading ? (
            <p className="empty">Add a floor first; every table belongs to one.</p>
          ) : null}
          {tables.loading ? <Loading /> : null}
          {tables.error ? <Alert>{tables.error}</Alert> : null}
          {tables.data && tables.data.tables.length === 0 ? (
            <p className="empty">No tables here yet.</p>
          ) : null}
          {tables.data && tables.data.tables.length > 0 ? (
            <TablesTable
              tables={tables.data.tables}
              floorName={floorName}
              activeFloors={activeFloors}
              canManage={canManage}
              branchId={branch.id}
              onDone={done}
              onError={failed}
            />
          ) : null}
        </>
      ) : null}
    </>
  );
}

function FloorsSection({
  branchId,
  floors,
  loading,
  error,
  canManage,
  onDone,
  onError,
}: {
  branchId: string;
  floors: FloorDto[];
  loading: boolean;
  error: string | null;
  canManage: boolean;
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
}) {
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const add = useSubmit();
  const rename = useSubmit();

  async function onAdd(e: FormEvent) {
    e.preventDefault();
    const saved = await add.submit(createFloorSchema, { name }, (body) =>
      api.post<{ floor: FloorDto }>(`/tenant/branches/${branchId}/floors`, body),
    );
    if (saved) {
      setName('');
      setAdding(false);
      onDone(`Floor ${saved.floor.name} added.`);
    }
  }

  async function onRename(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const saved = await rename.submit(updateFloorSchema, { name: editing.name }, (body) =>
      api.patch<{ floor: FloorDto }>(`/tenant/floors/${editing.id}`, body),
    );
    if (saved) {
      setEditing(null);
      onDone(`Floor renamed to ${saved.floor.name}.`);
    }
  }

  async function setArchived(floor: FloorDto, archive: boolean) {
    setBusy(true);
    try {
      await api.post(`/tenant/floors/${floor.id}/${archive ? 'archive' : 'restore'}`);
      onDone(`Floor ${floor.name} ${archive ? 'archived' : 'restored'}.`);
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Floors"
      actions={
        canManage && !adding ? (
          <button type="button" className="primary small" onClick={() => setAdding(true)}>
            <Icon name="plus" /> Add floor
          </button>
        ) : null
      }
    >
      {adding ? (
        <form className="inline-form create-form" onSubmit={onAdd} noValidate>
          <TextField
            label="New floor name"
            placeholder="e.g. Ground floor, Terrace"
            value={name}
            error={add.errors.name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="primary" disabled={add.busy}>
            Save floor
          </button>
          <button
            type="button"
            onClick={() => {
              setAdding(false);
              setName('');
            }}
          >
            Cancel
          </button>
          {add.message ? <Alert>{add.message}</Alert> : null}
        </form>
      ) : null}
      {loading ? <Loading /> : null}
      {error ? <Alert>{error}</Alert> : null}
      {floors.length === 0 && !loading && !adding ? <p className="empty">No floors yet.</p> : null}
      {floors.length > 0 ? (
        <ul className="plain floor-list">
          {floors.map((f) => (
            <li key={f.id}>
              {editing?.id === f.id ? (
                <form className="inline-form" onSubmit={onRename} noValidate>
                  <TextField
                    label={`New name for ${f.name}`}
                    value={editing.name}
                    error={rename.errors.name}
                    onChange={(e) => setEditing({ id: f.id, name: e.target.value })}
                  />
                  <button type="submit" className="primary" disabled={rename.busy}>
                    Save
                  </button>
                  <button type="button" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                  {rename.message ? <Alert>{rename.message}</Alert> : null}
                </form>
              ) : (
                <>
                  <span>{f.name}</span> <StatusBadge status={f.status} />
                  {canManage ? (
                    <span className="row-actions">
                      {f.status === 'active' ? (
                        <>
                          <button
                            aria-label={`Rename ${f.name}`}
                            type="button"
                            disabled={busy}
                            onClick={() => setEditing({ id: f.id, name: f.name })}
                          >
                            Rename
                          </button>
                          <button
                            className="quiet-danger"
                            aria-label={`Archive floor ${f.name}`}
                            type="button"
                            disabled={busy}
                            onClick={() => void setArchived(f, true)}
                          >
                            Archive
                          </button>
                        </>
                      ) : (
                        <button
                          aria-label={`Restore floor ${f.name}`}
                          type="button"
                          disabled={busy}
                          onClick={() => void setArchived(f, false)}
                        >
                          Restore
                        </button>
                      )}
                    </span>
                  ) : null}
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  );
}

function AddTableForm({
  branchId,
  floors,
  onDone,
  onClose,
}: {
  branchId: string;
  floors: FloorDto[];
  onDone: (text: string) => void;
  onClose: () => void;
}) {
  const [values, setValues] = useState({ floorId: floors[0]?.id ?? '', code: '', seats: '4' });
  const form = useSubmit();
  const floorId = floors.some((f) => f.id === values.floorId)
    ? values.floorId
    : (floors[0]?.id ?? '');

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const saved = await form.submit(
      createTableSchema,
      { floorId, code: values.code, seats: Number(values.seats) },
      (body) => api.post<{ table: TableDto }>(`/tenant/branches/${branchId}/tables`, body),
    );
    if (saved) {
      setValues((v) => ({ ...v, code: '' }));
      onDone(`Table ${saved.table.code} added with its QR code.`);
    }
  }

  return (
    <form className="inline-form create-form" onSubmit={onSubmit} noValidate>
      <SelectField
        label="Floor"
        value={floorId}
        options={floors.map((f) => [f.id, f.name] as const)}
        onChange={(e) => setValues({ ...values, floorId: e.target.value })}
      />
      <TextField
        label="Table code"
        placeholder="e.g. T1 or A-12"
        autoFocus
        value={values.code}
        error={form.errors.code}
        onChange={(e) => setValues({ ...values, code: e.target.value })}
      />
      <TextField
        label="Seats"
        type="number"
        min={1}
        max={50}
        value={values.seats}
        error={form.errors.seats}
        onChange={(e) => setValues({ ...values, seats: e.target.value })}
      />
      <button type="submit" className="primary" disabled={form.busy}>
        Save table
      </button>
      <button type="button" onClick={onClose}>
        Close
      </button>
      {form.message ? <Alert>{form.message}</Alert> : null}
    </form>
  );
}

function TablesTable({
  tables,
  floorName,
  activeFloors,
  canManage,
  branchId,
  onDone,
  onError,
}: {
  tables: TableDto[];
  floorName: Map<string, string>;
  activeFloors: FloorDto[];
  canManage: boolean;
  branchId: string;
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
}) {
  const [editing, setEditing] = useState<TableDto | null>(null);
  const [showQr, setShowQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function act(t: TableDto, action: 'archive' | 'restore' | 'qr/regenerate') {
    if (
      action === 'qr/regenerate' &&
      !window.confirm(
        `Make a new QR code for table ${t.code}? The code printed now stops working at once.`,
      )
    )
      return;
    if (
      action === 'archive' &&
      !window.confirm(`Archive table ${t.code}? Its QR code stops working.`)
    )
      return;
    setBusy(true);
    try {
      await api.post(`/tenant/tables/${t.id}/${action}`);
      onDone(
        action === 'qr/regenerate'
          ? `New QR code made for table ${t.code}. Print it and replace the old one.`
          : `Table ${t.code} ${action === 'archive' ? 'archived' : 'restored'}.`,
      );
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <table className="table table--fixed table--stack">
      <colgroup>
        <col className="col-code" />
        <col />
        <col className="col-seats" />
        <col className="col-status" />
        <col className="col-qr" />
        {canManage ? <col className="col-actions--wide" /> : null}
      </colgroup>
      <thead>
        <tr>
          <th>Table</th>
          <th>Floor</th>
          <th>Seats</th>
          <th>Status</th>
          <th>QR code</th>
          {canManage ? <th aria-label="Actions" /> : null}
        </tr>
      </thead>
      <tbody>
        {tables.map((t) =>
          editing?.id === t.id ? (
            <tr key={t.id}>
              <td colSpan={canManage ? 6 : 5}>
                <EditTableForm
                  table={t}
                  floors={activeFloors}
                  onCancel={() => setEditing(null)}
                  onSaved={(saved) => {
                    setEditing(null);
                    onDone(`Table ${saved.code} saved.`);
                  }}
                />
              </td>
            </tr>
          ) : (
            <Fragment key={t.id}>
              <tr className={showQr === t.id ? 'row--open' : undefined}>
                <td>{t.code}</td>
                <td>{floorName.get(t.floorId) ?? '—'}</td>
                <td>{t.seats}</td>
                <td>
                  <StatusBadge status={t.status} />
                </td>
                <td>
                  {t.qr ? (
                    <button
                      type="button"
                      className="link"
                      aria-expanded={showQr === t.id}
                      aria-controls={`qr-${t.id}`}
                      aria-label={`QR code of table ${t.code}`}
                      onClick={() => setShowQr(showQr === t.id ? null : t.id)}
                    >
                      {showQr === t.id ? 'Hide QR' : 'Show QR'}
                    </button>
                  ) : (
                    <span className="muted small">None while archived</span>
                  )}
                </td>
                {canManage ? (
                  <td className="row-actions">
                    {t.status === 'active' ? (
                      <>
                        <button
                          aria-label={`Edit table ${t.code}`}
                          type="button"
                          disabled={busy}
                          onClick={() => setEditing(t)}
                        >
                          Edit
                        </button>
                        <button
                          aria-label={`New QR code for table ${t.code}`}
                          type="button"
                          disabled={busy}
                          onClick={() => void act(t, 'qr/regenerate')}
                        >
                          New QR code
                        </button>
                        <button
                          className="quiet-danger"
                          aria-label={`Archive table ${t.code}`}
                          type="button"
                          disabled={busy}
                          onClick={() => void act(t, 'archive')}
                        >
                          Archive
                        </button>
                      </>
                    ) : (
                      <button
                        aria-label={`Restore table ${t.code}`}
                        type="button"
                        disabled={busy}
                        onClick={() => void act(t, 'restore')}
                      >
                        Restore
                      </button>
                    )}
                  </td>
                ) : null}
              </tr>
              {t.qr && showQr === t.id ? (
                <tr className="qr-row">
                  <td colSpan={canManage ? 6 : 5}>
                    <QrPreview
                      id={`qr-${t.id}`}
                      url={t.qr.url}
                      tableCode={t.code}
                      floor={floorName.get(t.floorId)}
                      printHref={`/tables/print?outlet=${branchId}&table=${t.id}`}
                    />
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ),
        )}
      </tbody>
    </table>
  );
}

/** A table's QR code beside its address and actions: one compact strip under the row. */
function QrPreview({
  id,
  url,
  tableCode,
  floor,
  printHref,
}: {
  id: string;
  url: string;
  tableCode: string;
  floor: string | undefined;
  printHref: string;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="qr-preview" id={id}>
      <QrCode value={url} label={`QR code for table ${tableCode}`} size={112} />
      <div className="qr-preview__body">
        <p className="qr-preview__title">
          Table {tableCode}
          {floor ? <span className="muted"> · {floor}</span> : null}
        </p>
        <p className="qr-preview__url small">
          <a href={url} target="_blank" rel="noreferrer" title={url}>
            {url}
          </a>
        </p>
        <div className="qr-preview__actions">
          <QrDownloadButton info={{ url, tableCode }} className="button small" />
          <button type="button" className="small" onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy link'}
          </button>
          <Link className="button small" to={printHref}>
            Print this code
          </Link>
        </div>
      </div>
    </div>
  );
}

function EditTableForm({
  table,
  floors,
  onCancel,
  onSaved,
}: {
  table: TableDto;
  floors: FloorDto[];
  onCancel: () => void;
  onSaved: (t: TableDto) => void;
}) {
  const [values, setValues] = useState({
    floorId: table.floorId,
    code: table.code,
    seats: String(table.seats),
  });
  const form = useSubmit();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const patch: Record<string, unknown> = {};
    if (values.floorId !== table.floorId) patch.floorId = values.floorId;
    if (values.code.trim().toUpperCase() !== table.code) patch.code = values.code;
    if (Number(values.seats) !== table.seats) patch.seats = Number(values.seats);
    if (Object.keys(patch).length === 0) {
      onCancel();
      return;
    }
    const saved = await form.submit(updateTableSchema, patch, (body) =>
      api.patch<{ table: TableDto }>(`/tenant/tables/${table.id}`, body),
    );
    if (saved) onSaved(saved.table);
  }

  const floorOptions = floors.some((f) => f.id === table.floorId)
    ? floors
    : [{ id: table.floorId, name: '(archived floor)' } as FloorDto, ...floors];

  return (
    <form className="inline-form" onSubmit={onSubmit} noValidate>
      <SelectField
        label="Floor"
        value={values.floorId}
        error={form.errors.floorId}
        options={floorOptions.map((f) => [f.id, f.name] as const)}
        onChange={(e) => setValues({ ...values, floorId: e.target.value })}
      />
      <TextField
        label="Table code"
        value={values.code}
        error={form.errors.code}
        onChange={(e) => setValues({ ...values, code: e.target.value })}
      />
      <TextField
        label="Seats"
        type="number"
        min={1}
        max={50}
        value={values.seats}
        error={form.errors.seats}
        onChange={(e) => setValues({ ...values, seats: e.target.value })}
      />
      <button type="submit" className="primary" disabled={form.busy}>
        Save table
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      {form.message ? <Alert>{form.message}</Alert> : null}
    </form>
  );
}
