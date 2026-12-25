import {
  ORDER_RADIUS_PRESETS,
  updateBranchSettingsSchema,
  type BranchSettingsDto,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { api, ApiError, errorMessage } from '../lib/api';
import {
  orderAreaBody,
  orderAreaForm,
  splitCoordinates,
  type OrderAreaForm,
} from '../lib/order-area';
import { Alert, SelectField, TextField } from './ui';

/**
 * Where an outlet is and how near guests must be to order from their phones (D-249). The
 * server refuses anyone further away; off, nothing is asked of guests.
 */
export function OrderAreaPanel({
  settings,
  onSaved,
}: {
  settings: BranchSettingsDto;
  onSaved: (settings: BranchSettingsDto) => void;
}) {
  const [form, setForm] = useState(() => orderAreaForm(settings));
  const [busy, setBusy] = useState(false);
  const [finding, setFinding] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function change(next: Partial<OrderAreaForm>) {
    setForm((f) => ({ ...f, ...next }));
    setNotice(null);
  }

  function locate() {
    setError(null);
    setNotice(null);
    if (!navigator.geolocation) {
      setError('This browser cannot find its location. Type the coordinates instead.');
      return;
    }
    setFinding(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setFinding(false);
        change({ latitude: coords.latitude.toFixed(6), longitude: coords.longitude.toFixed(6) });
        setNotice(
          `Location found, to within about ${Math.ceil(coords.accuracy)} metres. Check it on the map, then save.`,
        );
      },
      (e) => {
        setFinding(false);
        setError(
          e.code === 1
            ? 'Allow location for this page in your browser, or type the coordinates.'
            : 'The location could not be found. Try again, or type the coordinates.',
        );
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setErrors({});
    const body = updateBranchSettingsSchema.safeParse(orderAreaBody(form));
    if (!body.success) {
      setErrors(byField(body.error.issues.map((i) => [i.path.join('.'), i.message])));
      return;
    }
    setBusy(true);
    try {
      const res = await api.put<{ settings: BranchSettingsDto }>(
        `/tenant/branches/${settings.branchId}/settings`,
        body.data,
      );
      setForm(orderAreaForm(res.settings));
      setNotice(
        res.settings.locationOrdering
          ? `Saved. Phones order only within ${res.settings.orderRadiusM} metres of this outlet.`
          : 'Saved. Phones can order from anywhere.',
      );
      onSaved(res.settings);
    } catch (err) {
      if (err instanceof ApiError && err.fields.length > 0) {
        setErrors(byField(err.fields.map((f) => [f.path, f.message])));
      } else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const { latitude, longitude } = form;
  const mapped = splitCoordinates(`${latitude},${longitude}`);
  return (
    <section className="panel billing-settings" aria-labelledby="order-area-title">
      <h2 id="order-area-title">Ordering area</h2>
      <form onSubmit={(e) => void submit(e)} noValidate>
        <label className="check">
          <input
            type="checkbox"
            checked={form.on}
            onChange={(e) => change({ on: e.target.checked })}
          />
          Location-based ordering
        </label>
        <p className="small muted">
          When on, a guest’s phone must share its location, and can join a table and order only near
          this outlet. Orders your staff take are not affected.
        </p>
        <div className="form-grid">
          <TextField
            label="Latitude"
            inputMode="decimal"
            placeholder="12.971599"
            value={latitude}
            error={errors.latitude}
            onChange={(e) =>
              change(splitCoordinates(e.target.value) ?? { latitude: e.target.value })
            }
          />
          <TextField
            label="Longitude"
            inputMode="decimal"
            placeholder="77.594566"
            value={longitude}
            error={errors.longitude}
            onChange={(e) => change({ longitude: e.target.value })}
          />
        </div>
        <p className="small muted">
          Stand in the outlet and use your location, or paste both numbers from a map into Latitude.
        </p>
        <div className="actions order-area__find">
          <button type="button" className="button" disabled={finding} onClick={locate}>
            {finding ? 'Finding…' : 'Use my current location'}
          </button>
          {mapped ? (
            <a
              href={`https://www.google.com/maps?q=${mapped.latitude},${mapped.longitude}`}
              target="_blank"
              rel="noreferrer"
            >
              Check on the map
            </a>
          ) : null}
        </div>
        <SelectField
          label="Allowed distance"
          value={form.radius}
          options={RADIUS_OPTIONS}
          onChange={(e) => change({ radius: e.target.value })}
        />
        {form.radius === 'custom' ? (
          <TextField
            label="Distance in metres"
            inputMode="numeric"
            value={form.customRadius}
            error={errors.orderRadiusM}
            onChange={(e) => change({ customRadius: e.target.value })}
          />
        ) : null}
        <p className="small muted">
          Phones can be 20 to 50 metres off indoors, so 100 metres or more suits most outlets.
        </p>
        {error ? <Alert>{error}</Alert> : null}
        {notice ? <Alert kind="success">{notice}</Alert> : null}
        <button type="submit" className="button button--primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save ordering area'}
        </button>
      </form>
    </section>
  );
}

const RADIUS_OPTIONS = [
  ...ORDER_RADIUS_PRESETS.map((m) => [String(m), `${m} metres`] as const),
  ['custom', 'Another distance'] as const,
];

/** `location.latitude` belongs to Latitude; a fault of the whole position shows there too. */
function byField(pairs: [string, string][]): Record<string, string> {
  return Object.fromEntries(
    pairs.reverse().map(([path, message]) => {
      const field = path.split('.').pop() ?? '';
      return [field === 'location' ? 'latitude' : field, message];
    }),
  );
}
