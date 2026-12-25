import {
  addShiftSchema,
  correctShiftSchema,
  durationText,
  type MemberDto,
  type ShiftDto,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Alert, Loading, Section, SelectField, TextField } from '../../components/ui';
import { api } from '../../lib/api';
import { useSubmit } from '../../lib/forms';
import { useLoad } from '../../lib/hooks';
import { formatIst, istInputToMs, msToIstInput } from '../../lib/reports';
import { useSession } from '../../lib/session';

type Outlet = { id: string; name: string };

/** Everyone's shifts, with a manager's additions and corrections (D-243). */
export function Attendance({
  shifts,
  more,
  outlets,
  onChanged,
}: {
  shifts: ShiftDto[];
  more: boolean;
  outlets: Outlet[];
  onChanged: () => void;
}) {
  const { can } = useSession();
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  function saved(text: string) {
    setMessage(text);
    setEditing(null);
    setAdding(false);
    onChanged();
  }
  return (
    <Section
      title="Shifts"
      description="Waiters start and end a shift by going on and off duty; everyone else on their Dashboard. All times are India time."
      actions={
        can('staff.manage') && !adding ? (
          <button type="button" className="no-print" onClick={() => setAdding(true)}>
            Add a shift
          </button>
        ) : null
      }
    >
      {message ? <Alert kind="success">{message}</Alert> : null}
      {more ? <Alert kind="info">Only the latest 500 are shown. Choose fewer days.</Alert> : null}
      {adding ? (
        <AddShift outlets={outlets} onDone={saved} onCancel={() => setAdding(false)} />
      ) : null}
      {shifts.length === 0 ? (
        <p className="empty">No shifts in this period.</p>
      ) : (
        <table className="table table--stack">
          <thead>
            <tr>
              <th>Person</th>
              <th>Outlet</th>
              <th>Started</th>
              <th>Ended</th>
              <th className="num">Worked</th>
              <th className="no-print" />
            </tr>
          </thead>
          <tbody>
            {shifts.map((s) =>
              editing === s.id ? (
                <tr key={s.id}>
                  <td colSpan={6}>
                    <CorrectShift shift={s} onDone={saved} onCancel={() => setEditing(null)} />
                  </td>
                </tr>
              ) : (
                <tr key={s.id}>
                  <td>
                    <strong>{s.name}</strong>
                    {s.corrected ? (
                      <span className="small muted recipe-summary">Entered by a manager</span>
                    ) : null}
                  </td>
                  <td>{s.branchName}</td>
                  <td>{formatIst(s.startedAt)}</td>
                  <td>
                    {s.endedAt !== null ? (
                      formatIst(s.endedAt)
                    ) : s.check ? (
                      <span className="low-stock__below">Never ended</span>
                    ) : (
                      'Working now'
                    )}
                  </td>
                  <td className="num">{durationText(s.workedMs)}</td>
                  <td className="row-actions no-print">
                    {s.editable ? (
                      <button type="button" onClick={() => setEditing(s.id)}>
                        Correct
                      </button>
                    ) : null}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      )}
    </Section>
  );
}

type Done = { onDone: (message: string) => void; onCancel: () => void };

function CorrectShift({ shift: s, onDone, onCancel }: { shift: ShiftDto } & Done) {
  const [started, setStarted] = useState(msToIstInput(s.startedAt));
  const [ended, setEnded] = useState(s.endedAt === null ? '' : msToIstInput(s.endedAt));
  const { busy, errors, message, submit } = useSubmit();
  async function save(e: FormEvent) {
    e.preventDefault();
    const body = {
      startedAt: istInputToMs(started),
      endedAt: istInputToMs(ended),
      version: s.version,
    };
    const ok = await submit(correctShiftSchema, body, (input) =>
      api.put(`/tenant/shifts/${s.id}`, input),
    );
    if (ok) onDone(`${s.name}’s shift was corrected.`);
  }
  return (
    <form className="inline-form" onSubmit={(e) => void save(e)} noValidate>
      <TextField
        label={`${s.name} started`}
        type="datetime-local"
        value={started}
        error={errors.startedAt}
        onChange={(e) => setStarted(e.target.value)}
      />
      <TextField
        label="Ended"
        type="datetime-local"
        value={ended}
        error={errors.endedAt}
        onChange={(e) => setEnded(e.target.value)}
      />
      <button type="submit" className="primary" disabled={busy}>
        Save
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      {message ? <Alert>{message}</Alert> : null}
    </form>
  );
}

function AddShift({ outlets, onDone, onCancel }: { outlets: Outlet[] } & Done) {
  const members = useLoad((signal) =>
    api.get<{ members: MemberDto[] }>('/tenant/members', signal).then((r) => r.members),
  );
  const [form, setForm] = useState({
    membershipId: '',
    branchId: outlets.length === 1 ? (outlets[0]?.id ?? '') : '',
    started: '',
    ended: '',
  });
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const { busy, errors, message, submit } = useSubmit();
  async function save(e: FormEvent) {
    e.preventDefault();
    const body = {
      membershipId: form.membershipId,
      branchId: form.branchId,
      startedAt: istInputToMs(form.started),
      endedAt: istInputToMs(form.ended),
    };
    if (await submit(addShiftSchema, body, (input) => api.post('/tenant/shifts', input))) {
      onDone('The shift was added.');
    }
  }
  if (members.loading) return <Loading />;
  if (members.error) return <Alert>{members.error}</Alert>;
  return (
    <form className="form-grid report-form" onSubmit={(e) => void save(e)} noValidate>
      <SelectField
        label="Person"
        value={form.membershipId}
        error={errors.membershipId ? 'Choose a person who works in this outlet' : undefined}
        options={[
          ['', 'Choose a person'],
          ...(members.data ?? [])
            .filter((m) => m.status === 'active')
            .map((m) => [m.membershipId, m.displayName] as const),
        ]}
        onChange={(e) => set({ membershipId: e.target.value })}
      />
      <SelectField
        label="Outlet"
        value={form.branchId}
        error={errors.branchId ? 'Choose an outlet' : undefined}
        options={[['', 'Choose an outlet'], ...outlets.map((b) => [b.id, b.name] as const)]}
        onChange={(e) => set({ branchId: e.target.value })}
      />
      <TextField
        label="Started"
        type="datetime-local"
        value={form.started}
        error={errors.startedAt}
        onChange={(e) => set({ started: e.target.value })}
      />
      <TextField
        label="Ended"
        type="datetime-local"
        value={form.ended}
        error={errors.endedAt}
        onChange={(e) => set({ ended: e.target.value })}
      />
      <div className="report-form__end">
        {message ? <Alert>{message}</Alert> : null}
        <button type="submit" className="primary" disabled={busy}>
          Add shift
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
