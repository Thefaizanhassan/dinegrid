import { durationText, type BranchDto, type MyShiftDto } from '@dinegrid/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../lib/api';
import { useLoad } from '../lib/hooks';
import { formatIst } from '../lib/reports';
import { gated } from '../pages/inventory/shared';
import { Alert, SelectField } from './ui';

/** Start and end one's own shift (D-243); nothing is shown when the plan has no reports. */
export function MyShift() {
  const load = useLoad((signal) =>
    gated(api.get<{ shift: MyShiftDto }>('/tenant/shifts/me', signal).then((r) => r.shift)),
  );
  const outlets = useLoad((signal) =>
    api
      .get<{ branches: BranchDto[] }>('/tenant/branches?status=active', signal)
      .then((r) => r.branches),
  );
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shift = load.data;
  const list = outlets.data ?? [];
  if (!shift || list.length === 0) return null;
  const branchId = chosen || (list.length === 1 ? (list[0]?.id ?? '') : '');

  async function act(path: 'start' | 'end') {
    setBusy(true);
    setError(null);
    try {
      const body = path === 'start' ? { branchId } : {};
      const r = await api.post<{ shift: MyShiftDto }>(`/tenant/shifts/me/${path}`, body);
      load.setData(r.shift);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const { open } = shift;
  return (
    <section className="panel duty-me my-shift" aria-labelledby="my-shift-title">
      <div>
        <h2 id="my-shift-title">{open ? 'You are at work' : 'Your shift'}</h2>
        <p className="small muted">
          {open ? `At ${open.branchName} since ${formatIst(open.startedAt)}. ` : ''}
          {shift.weekMs >= 60_000
            ? `${durationText(shift.weekMs)} worked in the last 7 days.`
            : open
              ? ''
              : 'Nothing worked in the last 7 days yet.'}
        </p>
      </div>
      {open?.viaDuty ? (
        <p className="small">
          It ends when you go off duty on <Link to="/my-tables">My tables</Link>.
        </p>
      ) : open ? (
        <button type="button" disabled={busy} onClick={() => void act('end')}>
          End shift
        </button>
      ) : (
        <div className="inline-form">
          {list.length > 1 ? (
            <SelectField
              label="Outlet"
              value={branchId}
              options={[['', 'Choose an outlet'], ...list.map((b) => [b.id, b.name] as const)]}
              onChange={(e) => setChosen(e.target.value)}
            />
          ) : null}
          <button
            type="button"
            className="primary"
            disabled={busy || !branchId}
            onClick={() => void act('start')}
          >
            Start shift
          </button>
        </div>
      )}
      {error ? <Alert>{error}</Alert> : null}
    </section>
  );
}
