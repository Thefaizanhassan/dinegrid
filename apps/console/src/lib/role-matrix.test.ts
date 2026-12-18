import { describe, expect, it } from 'vitest';
import { MEMBERSHIP_ROLES, PERMISSIONS, ROLE_LABELS, ROLE_PERMISSIONS } from '@dinegrid/shared';
import doc from '../../../../docs/roles-and-permissions.md?raw';

/** docs/roles-and-permissions.md shows the matrix the server enforces; this keeps them equal. */
function roleMatrix(): string {
  const head = `| Permission | ${MEMBERSHIP_ROLES.map((r) => ROLE_LABELS[r]).join(' | ')} |`;
  const rule = `|---|${MEMBERSHIP_ROLES.map(() => ':---:').join('|')}|`;
  const rows = PERMISSIONS.map(
    (p) =>
      `| \`${p}\` | ${MEMBERSHIP_ROLES.map((r) => (ROLE_PERMISSIONS[r].includes(p) ? '✓' : '—')).join(' | ')} |`,
  );
  return [head, rule, ...rows].join('\n');
}

describe('the documented role matrix', () => {
  it('matches ROLE_PERMISSIONS', () => {
    const section = /<!-- matrix:start -->\n([\s\S]*?)\n<!-- matrix:end -->/.exec(doc)?.[1];
    expect(section, `Paste this between the markers:\n${roleMatrix()}`).toBe(roleMatrix());
  });
});
