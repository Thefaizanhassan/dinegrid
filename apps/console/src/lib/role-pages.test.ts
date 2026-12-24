import { describe, expect, it } from 'vitest';
import {
  MEMBERSHIP_ROLES,
  ROLE_LABELS,
  ROLE_PERMISSIONS,
  type MembershipRole,
  type MembershipSummary,
  type Permission,
} from '@dinegrid/shared';
import doc from '../../../../docs/restaurant-setup-manual.md?raw';
import { consoleNav } from './nav';

function pagesOf(role: MembershipRole): string[] {
  const active = { tenantStatus: 'active', role, allBranches: true } as MembershipSummary;
  const can = (p: Permission) => (ROLE_PERMISSIONS[role] as readonly Permission[]).includes(p);
  return consoleNav({ active, can, isSuperAdmin: false }).flatMap((g) =>
    g.links.map((l) => l.label),
  );
}

/** docs/restaurant-setup-manual.md shows the pages each role's menu holds; this keeps them equal. */
function rolePages(): string {
  const pages = new Map(MEMBERSHIP_ROLES.map((r) => [r, new Set(pagesOf(r))]));
  const all = pagesOf('owner');
  for (const role of MEMBERSHIP_ROLES)
    for (const page of pagesOf(role)) if (!all.includes(page)) all.push(page);
  return [
    `| Page | ${MEMBERSHIP_ROLES.map((r) => ROLE_LABELS[r]).join(' | ')} |`,
    `|---|${MEMBERSHIP_ROLES.map(() => ':---:').join('|')}|`,
    ...all.map(
      (page) =>
        `| ${page} | ${MEMBERSHIP_ROLES.map((r) => (pages.get(r)?.has(page) ? '✓' : '—')).join(' | ')} |`,
    ),
  ].join('\n');
}

describe('the documented pages of each role', () => {
  it('match the console menu', () => {
    const section = /<!-- pages:start -->\n([\s\S]*?)\n<!-- pages:end -->/.exec(doc)?.[1];
    expect(section, `Paste this between the markers:\n${rolePages()}`).toBe(rolePages());
  });
});
