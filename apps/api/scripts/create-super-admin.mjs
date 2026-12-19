#!/usr/bin/env node
// Creates the first DineGrid Super Admin (or promotes an existing account) in D1.
//
//   SUPER_ADMIN_PASSWORD='…' pnpm --filter @dinegrid/api create-super-admin \
//     --email admin@example.com --name "Platform Admin" [--remote]
//   pnpm --filter @dinegrid/api create-super-admin --email someone@example.com --promote [--remote]
//
// Without SUPER_ADMIN_PASSWORD the password is read from standard input (first line).
// --remote writes to the deployed database (needs `wrangler login`); default is local.
// --env staging|production picks the deployed environment (with --remote).
// --persist-to <dir> uses a local database kept in <dir> (as `wrangler dev --persist-to`).
// The password is hashed here and never passed on a command line or written to disk
// except inside a temporary SQL file that is deleted straight after.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  hashPassword,
  normalizeEmail,
  superAdminSql,
  uuidV7,
  validateInput,
  verifySql,
} from './lib/super-admin.mjs';

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    remote: { type: 'boolean', default: false },
    promote: { type: 'boolean', default: false },
    'persist-to': { type: 'string' },
    env: { type: 'string' },
  },
});

async function readPassword() {
  if (process.env.SUPER_ADMIN_PASSWORD) return process.env.SUPER_ADMIN_PASSWORD;
  if (process.stdin.isTTY)
    process.stderr.write('Password (input is visible; prefer SUPER_ADMIN_PASSWORD): ');
  let data = '';
  for await (const chunk of process.stdin) {
    data += chunk;
    if (data.includes('\n')) break;
  }
  return data.split(/\r?\n/)[0] ?? '';
}

function wrangler(args) {
  return execFileSync(
    'npx',
    [
      'wrangler',
      'd1',
      'execute',
      'DB',
      values.remote ? '--remote' : '--local',
      ...(values['persist-to'] && !values.remote ? ['--persist-to', values['persist-to']] : []),
      ...(values.env ? ['--env', values.env] : []),
      ...args,
    ],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
}

/** Turns Wrangler's error into what to do next. */
function whyRejected(stderr) {
  if (/no such table/i.test(stderr)) {
    const migrate = values.remote
      ? `pnpm --filter @dinegrid/api db:migrate:${values.env ?? 'production'}`
      : 'pnpm --filter @dinegrid/api db:migrate:local';
    return `error: this database has no tables yet. Apply the migrations first:\n  ${migrate}\nthen run this command again.`;
  }
  if (/UNIQUE constraint failed/i.test(stderr)) {
    return 'error: an account with this email already exists. To make it a Super Admin, run again with --promote.';
  }
  return `error: the database rejected the change.\n${stderr.trim()}`;
}

const password = values.promote ? undefined : await readPassword();
const problems = validateInput({ ...values, password });
if (problems.length > 0) {
  for (const p of problems) console.error(`error: ${p}`);
  process.exit(1);
}

const now = Date.now();
const sql = superAdminSql({
  email: values.email,
  name: values.name,
  passwordHash: password === undefined ? undefined : await hashPassword(password),
  id: uuidV7(now),
  now,
  promote: values.promote,
});

const dir = mkdtempSync(join(tmpdir(), 'dinegrid-'));
try {
  const file = join(dir, 'super-admin.sql');
  writeFileSync(file, sql, { mode: 0o600 });
  wrangler(['--file', file, '--yes']);
} catch (error) {
  console.error(whyRejected(String(error?.stderr ?? '')));
  process.exit(1);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const out = wrangler(['--command', verifySql(values.email), '--json']);
const rows = JSON.parse(out).flatMap((r) => r.results ?? []);
const row = rows.find((r) => r.email === normalizeEmail(values.email));
if (row?.platform_role !== 'super_admin') {
  console.error('error: no such account was promoted. Check the email (and --remote).');
  process.exit(1);
}
console.log(
  `ok: ${row.email} is a Super Admin (${values.remote ? `remote${values.env ? ` ${values.env}` : ''}` : 'local'} database, status ${row.status}).`,
);
