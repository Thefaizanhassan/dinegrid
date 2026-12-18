import type { BranchDto } from '@dinegrid/shared';

/** "All outlets" or a chosen list of outlets, as the API's allBranches/branchIds pair. */
export function ScopePicker({
  branches,
  allBranches,
  branchIds,
  allowAll,
  error,
  onChange,
}: {
  branches: BranchDto[];
  allBranches: boolean;
  branchIds: string[];
  allowAll: boolean;
  error?: string | undefined;
  onChange: (value: { allBranches: boolean; branchIds: string[] }) => void;
}) {
  return (
    <fieldset className={`scope${error ? ' field--error' : ''}`}>
      <legend>Outlets</legend>
      {allowAll ? (
        <label className="check">
          <input
            type="checkbox"
            checked={allBranches}
            onChange={(e) =>
              onChange({
                allBranches: e.target.checked,
                branchIds: e.target.checked ? [] : branchIds,
              })
            }
          />
          All outlets (including future ones)
        </label>
      ) : null}
      {!allBranches
        ? branches.map((b) => (
            <label key={b.id} className="check">
              <input
                type="checkbox"
                checked={branchIds.includes(b.id)}
                onChange={(e) =>
                  onChange({
                    allBranches: false,
                    branchIds: e.target.checked
                      ? [...branchIds, b.id]
                      : branchIds.filter((id) => id !== b.id),
                  })
                }
              />
              {b.name} ({b.code})
            </label>
          ))
        : null}
      {!allBranches && branches.length === 0 ? (
        <p className="small muted">Add an outlet first.</p>
      ) : null}
      {error ? (
        <p className="field__error" role="alert">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
