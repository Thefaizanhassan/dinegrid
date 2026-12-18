// Fails when the Drizzle schema and the committed migrations disagree, i.e. someone changed
// src/db/schema without running `pnpm db:generate` (or edited a generated migration).
// Used in CI. Run from apps/api.
import { execFileSync } from 'node:child_process';

const run = (cmd, args) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

// 1. Migration history is internally consistent (snapshots, journal, no collisions).
run('drizzle-kit', ['check']);

// 2. Generating from the current schema produces nothing new.
run('drizzle-kit', ['generate', '--name=drift-check']);
// Compared with git's index, so staged-but-uncommitted migrations count as present.
const changes = [
  run('git', ['ls-files', '--others', '--exclude-standard', '--', 'migrations']),
  run('git', ['diff', '--name-only', '--', 'migrations']),
]
  .join('')
  .trim();
if (changes) {
  console.error(
    'Schema drift: src/db/schema does not match the committed migrations.\n' +
      'Run `pnpm db:generate --name=<change>` in apps/api, review the SQL, and commit it.\n' +
      changes,
  );
  process.exit(1);
}
console.log('Migrations match the schema.');
