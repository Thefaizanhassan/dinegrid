import { INDIAN_STATES, type BranchDto } from '@dinegrid/shared';
import { useState } from 'react';
import { BranchForm } from '../components/BranchForm';
import { Alert, Loading, PageHeader, FilterSelect, StatusBadge } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';

const STATE_NAMES = new Map<string, string>(INDIAN_STATES);
type Filter = 'active' | 'archived' | 'all';

export function BranchesPage() {
  const { can } = useSession();
  const canManage = can('branch.manage');
  const [filter, setFilter] = useState<Filter>('active');
  const list = useLoad(
    (signal) => api.get<{ branches: BranchDto[] }>(`/tenant/branches?status=${filter}`, signal),
    [filter],
  );
  const [editing, setEditing] = useState<BranchDto | 'new' | null>(null);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function act(branch: BranchDto, action: 'archive' | 'restore') {
    if (
      action === 'archive' &&
      !window.confirm(`Archive ${branch.name}? Staff limited to it lose access to it.`)
    )
      return;
    setBusyId(branch.id);
    setMessage(null);
    try {
      await api.post(`/tenant/branches/${branch.id}/${action}`);
      setMessage({
        kind: 'success',
        text: `${branch.name} ${action === 'archive' ? 'archived' : 'restored'}.`,
      });
      list.reload();
    } catch (error) {
      setMessage({ kind: 'error', text: errorMessage(error) });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <PageHeader title="Outlets">
        <FilterSelect
          label="Show outlets"
          value={filter}
          options={[
            ['active', 'Active'],
            ['archived', 'Archived'],
            ['all', 'All'],
          ]}
          onChange={(e) => setFilter(e.target.value as Filter)}
        />

        {canManage && editing === null ? (
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            Add outlet
          </button>
        ) : null}
      </PageHeader>
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {editing !== null ? (
        <BranchForm
          key={editing === 'new' ? 'new' : editing.id}
          {...(editing === 'new' ? {} : { branch: editing })}
          onCancel={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            setMessage({ kind: 'success', text: `${saved.name} saved.` });
            list.reload();
          }}
        />
      ) : null}
      {list.loading ? <Loading /> : null}
      {list.error ? <Alert>{list.error}</Alert> : null}
      {list.data && list.data.branches.length === 0 ? (
        <p className="empty">No outlets here yet.</p>
      ) : null}
      {list.data && list.data.branches.length > 0 ? (
        <table className="table table--stack">
          <thead>
            <tr>
              <th>Outlet</th>
              <th>Code</th>
              <th>Location</th>
              <th>GSTIN</th>
              <th>Status</th>
              {canManage ? <th aria-label="Actions" /> : null}
            </tr>
          </thead>
          <tbody>
            {list.data.branches.map((b) => (
              <tr key={b.id}>
                <td>{b.name}</td>
                <td>{b.code}</td>
                <td>
                  {b.city}, {STATE_NAMES.get(b.stateCode) ?? b.stateCode}
                </td>
                <td>{b.gstin ?? '—'}</td>
                <td>
                  <StatusBadge status={b.status} />
                </td>
                {canManage ? (
                  <td className="row-actions">
                    {b.status === 'active' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditing(b)}
                          disabled={busyId !== null}
                        >
                          Edit
                        </button>
                        <button
                          className="quiet-danger"
                          type="button"
                          onClick={() => act(b, 'archive')}
                          disabled={busyId !== null}
                        >
                          Archive
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => act(b, 'restore')}
                        disabled={busyId !== null}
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
