import type { BranchDto } from '@dinegrid/shared';
import { useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../lib/api';
import { useLoad } from '../lib/hooks';
import { Alert, Loading, SelectField } from './ui';

/**
 * The outlet a page works in, kept in the address (`?outlet=`) so a reload or a shared
 * link opens the same outlet. Only outlets the server lets this member see are offered;
 * with one outlet it is chosen automatically.
 */
export function useOutlet() {
  const [params, setParams] = useSearchParams();
  const list = useLoad(
    (signal) => api.get<{ branches: BranchDto[] }>('/tenant/branches?status=active', signal),
    [],
  );
  const branches = list.data?.branches ?? [];
  const requested = params.get('outlet');
  const branch =
    branches.find((b) => b.id === requested) ?? (branches.length === 1 ? branches[0] : undefined);

  useEffect(() => {
    if (branch && requested !== branch.id) {
      setParams(
        (p) => {
          p.set('outlet', branch.id);
          return p;
        },
        { replace: true },
      );
    }
  }, [branch, requested, setParams]);

  function choose(id: string) {
    setParams((p) => {
      if (id) p.set('outlet', id);
      else p.delete('outlet');
      return p;
    });
  }

  const picker = (
    <>
      {list.loading ? <Loading /> : null}
      {list.error ? <Alert>{list.error}</Alert> : null}
      {list.data && branches.length === 0 ? (
        <p className="muted">There is no active outlet yet. Add one under Outlets first.</p>
      ) : null}
      {branches.length > 1 ? (
        <div className="toolbar">
          <SelectField
            label="Outlet"
            value={branch?.id ?? ''}
            options={[
              ['', 'Choose an outlet'],
              ...branches.map((b) => [b.id, `${b.name} (${b.code})`] as const),
            ]}
            onChange={(e) => choose(e.target.value)}
          />
        </div>
      ) : null}
    </>
  );

  return { branch, picker };
}
