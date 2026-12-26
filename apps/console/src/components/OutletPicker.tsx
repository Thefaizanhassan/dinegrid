import type { BranchDto } from '@dinegrid/shared';
import { useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../lib/api';
import { useLoad } from '../lib/hooks';
import { chooseOutlet, outletLabel, recallOutlet, rememberOutlet } from '../lib/outlet-memory';
import { useSession } from '../lib/session';
import { LoadState, SelectField } from './ui';

/** The last list of outlets seen, so the next page starts with it and only then checks. */
let known: { who: string; branches: BranchDto[] } | null = null;

/**
 * The outlet a page works in, kept in the address (`?outlet=`) so a reload or a shared
 * link opens the same outlet, and remembered for pages opened without one. Only outlets the
 * server lets this member see are offered; with one outlet it is chosen automatically.
 */
export function useOutlet() {
  const [params, setParams] = useSearchParams();
  const { me } = useSession();
  const who = `${me?.activeTenantId ?? ''}:${me?.user.id ?? ''}`;
  const list = useLoad(async (signal) => {
    const res = await api.get<{ branches: BranchDto[] }>('/tenant/branches?status=active', signal);
    known = { who, branches: res.branches };
    return res;
  }, []);
  const branches = list.data?.branches ?? (known?.who === who ? known.branches : null);
  const requested = params.get('outlet');
  const remembered = recallOutlet(who);
  const branch = chooseOutlet(branches ?? [], requested, remembered?.id ?? null);

  useEffect(() => {
    if (!branch) return;
    rememberOutlet(who, {
      id: branch.id,
      label: outletLabel(branch),
      many: (branches?.length ?? 0) > 1,
    });
    if (requested !== branch.id) {
      setParams(
        (p) => {
          p.set('outlet', branch.id);
          return p;
        },
        { replace: true },
      );
    }
  }, [who, branch, branches?.length, requested, setParams]);

  function choose(id: string) {
    setParams(
      (p) => {
        if (id) p.set('outlet', id);
        else p.delete('outlet');
        return p;
      },
      // Another outlet is the same page: Back returns to the page before it.
      { replace: true },
    );
  }

  const picker = (
    <>
      {branches === null && remembered?.many ? (
        // The picker is on its way: hold its place, so the page does not move down for it.
        <div className="toolbar">
          <SelectField
            label="Outlet"
            disabled
            options={[['', requested && requested !== remembered.id ? '…' : remembered.label]]}
          />
        </div>
      ) : branches === null ? (
        <LoadState of={list} />
      ) : null}
      {branches === null && remembered?.many && list.error ? <LoadState of={list} /> : null}
      {branches && branches.length === 0 ? (
        <p className="empty">There is no active outlet yet. Add one under Outlets first.</p>
      ) : null}
      {branches && branches.length > 1 ? (
        <div className="toolbar">
          <SelectField
            label="Outlet"
            value={branch?.id ?? ''}
            options={[
              // Once an outlet is chosen there is always one: no way back to an empty page.
              ...(branch ? [] : [['', 'Choose an outlet'] as const]),
              ...branches.map((b) => [b.id, outletLabel(b)] as const),
            ]}
            onChange={(e) => choose(e.target.value)}
          />
        </div>
      ) : null}
    </>
  );

  return { branch, picker };
}
