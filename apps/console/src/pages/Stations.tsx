import {
  STATION_NAME_MAX_LENGTH,
  STATIONS_PER_BRANCH_MAX,
  type BranchDto,
  type MenuCatalogueDto,
  type StationDto,
  type StationsDto,
} from '@dinegrid/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { FoodMark } from '../components/FoodMark';
import { useOutlet } from '../components/OutletPicker';
import { Icon } from '../components/Icon';
import { Alert, Loading, PageHeader, SelectField, TextField } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { fieldErrors } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { dishesByCategory, draftFrom, routeChanges, type RouteDraft } from '../lib/kitchen';

type Message = { kind: 'error' | 'success'; text: string } | null;

/**
 * Kitchen stations of one outlet and which station makes each dish (Task 3.3). Dishes with
 * no route go to the default station. Changes apply to orders confirmed from then on.
 */
export function StationsPage() {
  const { branch, picker } = useOutlet();
  return (
    <>
      <PageHeader title="Kitchen stations">
        {branch ? (
          <Link className="button" to={`/kitchen?outlet=${branch.id}`}>
            Open the kitchen display
          </Link>
        ) : null}
      </PageHeader>
      {picker}
      {branch ? <OutletStations key={branch.id} branch={branch} /> : null}
    </>
  );
}

function OutletStations({ branch }: { branch: BranchDto }) {
  const data = useLoad(
    (signal) => api.get<StationsDto>(`/tenant/branches/${branch.id}/stations`, signal),
    [],
  );
  const [message, setMessage] = useState<Message>(null);
  const [adding, setAdding] = useState(false);

  if (data.loading && !data.data) return <Loading />;
  if (data.error || !data.data)
    return <Alert>{data.error ?? 'Could not load the stations.'}</Alert>;
  const { stations } = data.data;

  function updated(next: StationsDto | null, text: string) {
    setMessage({ kind: 'success', text });
    if (next) data.setData(next);
    else data.refresh();
  }
  function failed(error: unknown) {
    setMessage({ kind: 'error', text: errorMessage(error) });
    data.refresh();
  }

  return (
    <>
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      <section className="panel" aria-labelledby="stations-title">
        <div className="section__head">
          <h2 id="stations-title">Stations at {branch.name}</h2>
          {stations.length < STATIONS_PER_BRANCH_MAX && !adding ? (
            <div className="section__actions">
              <button type="button" className="primary small" onClick={() => setAdding(true)}>
                <Icon name="plus" /> Add station
              </button>
            </div>
          ) : null}
        </div>
        {stations.length === 0 ? (
          <p className="empty">
            No stations yet. Without one, every dish shows on the kitchen display under “All
            stations”. The first station you add takes every dish that has no route.
          </p>
        ) : (
          <ul className="stations">
            {stations.map((s) => (
              <StationRow key={s.id} station={s} onDone={updated} onError={failed} />
            ))}
          </ul>
        )}
        {stations.length < STATIONS_PER_BRANCH_MAX ? (
          adding ? (
            <AddStation
              branch={branch}
              first={stations.length === 0}
              onDone={(next, text) => {
                setAdding(false);
                updated(next, text);
              }}
              onCancel={() => setAdding(false)}
            />
          ) : null
        ) : (
          <p className="small muted">An outlet can have {STATIONS_PER_BRANCH_MAX} stations.</p>
        )}
      </section>
      {stations.length > 0 ? (
        <Routing branch={branch} data={data.data} onDone={updated} onError={failed} />
      ) : null}
    </>
  );
}

function AddStation({
  branch,
  first,
  onDone,
  onCancel,
}: {
  branch: BranchDto;
  first: boolean;
  onDone: (next: StationsDto | null, text: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function add() {
    setBusy(true);
    setErrors({});
    setError(null);
    try {
      const res = await api.post<{ station: StationDto }>(
        `/tenant/branches/${branch.id}/stations`,
        { name },
      );
      setName('');
      onDone(
        null,
        res.station.isDefault
          ? `${res.station.name} is added and takes every dish without a route.`
          : `${res.station.name} is added. Route dishes to it below.`,
      );
    } catch (e) {
      const fields = fieldErrors(e);
      if (Object.keys(fields).length > 0) setErrors(fields);
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="inline-form create-form"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <TextField
        label={first ? 'First station' : 'New station'}
        value={name}
        required
        maxLength={STATION_NAME_MAX_LENGTH}
        placeholder="Tandoor, Bar, Desserts…"
        autoFocus
        error={errors.name}
        onChange={(e) => setName(e.target.value)}
      />
      <button type="submit" className="primary" disabled={busy || name.trim() === ''}>
        {busy ? 'Saving…' : 'Save station'}
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      {error ? <Alert>{error}</Alert> : null}
    </form>
  );
}

function StationRow({
  station: s,
  onDone,
  onError,
}: {
  station: StationDto;
  onDone: (next: StationsDto | null, text: string) => void;
  onError: (error: unknown) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(s.name);
  const [nameError, setNameError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const archived = s.status === 'archived';

  async function run(work: () => Promise<string>) {
    setBusy(true);
    try {
      onDone(null, await work());
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  async function rename() {
    setBusy(true);
    setNameError(undefined);
    try {
      await api.patch(`/tenant/stations/${s.id}`, { name });
      setRenaming(false);
      onDone(null, `The station is now called ${name.trim()}.`);
    } catch (error) {
      const fields = fieldErrors(error);
      if (fields.name) setNameError(fields.name);
      else onError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="card station" aria-label={`Station ${s.name}`}>
      {renaming ? (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void rename();
          }}
        >
          <TextField
            label="Station name"
            value={name}
            required
            maxLength={STATION_NAME_MAX_LENGTH}
            error={nameError}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="primary" disabled={busy || name.trim() === ''}>
            Save
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setRenaming(false);
              setName(s.name);
              setNameError(undefined);
            }}
          >
            Cancel
          </button>
        </form>
      ) : (
        <div className="station__head">
          <strong>{s.name}</strong>
          {s.isDefault ? <span className="badge badge--default">Default</span> : null}
          {archived ? <span className="badge badge--archived">Archived</span> : null}
        </div>
      )}
      <p className="small muted">
        {s.routedItems === 1 ? '1 dish routed here' : `${s.routedItems} dishes routed here`}
        {s.isDefault ? ', plus every dish without a route' : ''} ·{' '}
        {s.openItems === 1 ? '1 item in the kitchen' : `${s.openItems} items in the kitchen`}
      </p>
      {!archived && !renaming ? (
        <div className="order__actions">
          <button type="button" disabled={busy} onClick={() => setRenaming(true)}>
            Rename
          </button>
          {!s.isDefault ? (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.patch(`/tenant/stations/${s.id}`, { isDefault: true });
                  return `${s.name} now takes every dish without a route.`;
                })
              }
            >
              Make default
            </button>
          ) : null}
          <button
            type="button"
            className="quiet-danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api.post(`/tenant/stations/${s.id}/archive`);
                return s.isDefault
                  ? `${s.name} is archived. Dishes without a route now have no station until you make another one the default.`
                  : `${s.name} is archived. Its dishes go to the default station.`;
              })
            }
          >
            Archive
          </button>
        </div>
      ) : null}
    </li>
  );
}

function Routing({
  branch,
  data,
  onDone,
  onError,
}: {
  branch: BranchDto;
  data: StationsDto;
  onDone: (next: StationsDto | null, text: string) => void;
  onError: (error: unknown) => void;
}) {
  const menu = useLoad(
    (signal) => api.get<MenuCatalogueDto>('/tenant/menu?status=active', signal),
    [],
  );
  const [draft, setDraft] = useState<RouteDraft>(() => draftFrom(data.routes));
  const [saving, setSaving] = useState(false);

  // Compare the actual saved routes, not the array reference.
  // Refreshing station data should not discard unsaved route edits.
  const savedRoutesKey = JSON.stringify(
    data.routes
      .map(({ itemId, stationId }) => [itemId, stationId] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  );

  useEffect(() => {
    const savedRoutes = JSON.parse(savedRoutesKey) as [string, string][];
    setDraft(Object.fromEntries(savedRoutes));
  }, [savedRoutesKey]);

  const active = data.stations.filter((s) => s.status === 'active');
  const fallback = active.find((s) => s.isDefault);
  const options: [string, string][] = [
    ['', fallback ? `Default (${fallback.name})` : 'No station'],
    ...active.map((s) => [s.id, s.name] as [string, string]),
  ];
  const changes = routeChanges(data.routes, draft);
  const changed = changes.reduce((n, c) => n + c.length, 0);

  async function save() {
    setSaving(true);
    try {
      let next: StationsDto | null = null;
      for (const routes of changes) {
        next = await api.put<StationsDto>(`/tenant/branches/${branch.id}/stations/routes`, {
          routes,
        });
      }
      onDone(
        next,
        `Routes are saved for ${changed === 1 ? '1 dish' : `${changed} dishes`}. They apply to orders confirmed from now on.`,
      );
    } catch (error) {
      onError(error);
    } finally {
      setSaving(false);
    }
  }

  if (menu.loading && !menu.data) return <Loading />;
  if (menu.error || !menu.data) return <Alert>{menu.error ?? 'Could not load the menu.'}</Alert>;
  const groups = dishesByCategory(menu.data);

  return (
    <section aria-labelledby="routing-title">
      <h2 id="routing-title">Which station makes each dish</h2>
      {groups.length === 0 ? (
        <p className="muted">
          The menu has no dishes yet. <Link to="/menu">Add dishes</Link> first.
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {groups.map(({ category, items }) => (
            <fieldset key={category.id} className="routing">
              <legend>{category.name}</legend>
              <SelectField
                label={`Send all of ${category.name} to`}
                value=""
                options={[
                  ['', 'Choose…'],
                  ...options.map(([v, t]) => [v || 'default', t] as const),
                ]}
                onChange={(e) => {
                  const value = e.target.value === 'default' ? '' : e.target.value;
                  if (e.target.value === '') return;
                  setDraft((d) => ({
                    ...d,
                    ...Object.fromEntries(items.map((i) => [i.id, value])),
                  }));
                }}
              />
              <ul className="routing__dishes">
                {items.map((item) => (
                  <li key={item.id}>
                    <SelectField
                      label={item.name}
                      value={draft[item.id] ?? ''}
                      options={options}
                      onChange={(e) => {
                        const value = e.target.value;
                        setDraft((d) => ({ ...d, [item.id]: value }));
                      }}
                    />
                    <FoodMark type={item.foodType} />
                  </li>
                ))}
              </ul>
            </fieldset>
          ))}
          <div className="actions">
            <button type="submit" className="primary" disabled={saving || changed === 0}>
              {saving ? 'Saving…' : 'Save routes'}
            </button>
            <button
              type="button"
              disabled={saving || changed === 0}
              onClick={() => setDraft(draftFrom(data.routes))}
            >
              Discard changes
            </button>
            {changed > 0 ? (
              <span className="small muted">
                {changed === 1 ? '1 dish changed' : `${changed} dishes changed`}
              </span>
            ) : null}
          </div>
        </form>
      )}
    </section>
  );
}
