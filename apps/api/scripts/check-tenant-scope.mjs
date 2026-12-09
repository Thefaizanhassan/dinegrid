// Tenant-isolation guard (docs/architecture.md §6, decision D-003). Used in CI. Run from apps/api.
//
// Every repository (src/**/repo.ts) is either
//   - tenant-scoped: each exported function takes `tdb: TenantDb` as its first parameter,
//     so its queries can only be built for the verified tenant; or
//   - explicitly marked in its first line as not tenant-owned, with a reason:
//       // tenant-scope: platform — <why>   (control-plane tables: tenants, users, plans…)
//       // tenant-scope: user — <why>       (a signed-in user's own rows across tenants)
//
// This is a structural check. The behaviour is proven by each module's isolation tests.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const MARKER = /^\/\/ tenant-scope: (platform|user) — \S.+/;
const EXPORTED_FUNCTION =
  /export\s+(?:async\s+)?function\s+(\w+)\s*(?:<[^>]*>)?\s*\(\s*([^,)]*)|export\s+const\s+(\w+)\s*=\s*(?:async\s*)?\(\s*([^,)]*)/g;
const TENANT_PARAM = /^tdb\s*:\s*TenantDb$/;

function* repoFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* repoFiles(path);
    else if (entry.name === 'repo.ts') yield path;
  }
}

const problems = [];
let checked = 0;
for (const file of repoFiles('src')) {
  checked++;
  const source = readFileSync(file, 'utf8');
  const name = relative('.', file);
  if (MARKER.test(source.split('\n', 1)[0] ?? '')) continue;

  if (/\bcreateDb\b/.test(source))
    problems.push(`${name}: must not call createDb(); take a TenantDb`);
  for (const match of source.matchAll(EXPORTED_FUNCTION)) {
    const fn = match[1] ?? match[3];
    const firstParam = (match[2] ?? match[4] ?? '').trim();
    if (!TENANT_PARAM.test(firstParam)) {
      problems.push(`${name}: ${fn}() must take "tdb: TenantDb" as its first parameter`);
    }
  }
}

if (problems.length > 0) {
  console.error(
    'Tenant scope check failed. Tenant-owned repositories must build every query from a\n' +
      'TenantDb; repositories of non-tenant tables need a "// tenant-scope:" first line.\n' +
      problems.map((p) => `  - ${p}`).join('\n'),
  );
  process.exit(1);
}
console.log(`Tenant scope: ${checked} repositories checked.`);
