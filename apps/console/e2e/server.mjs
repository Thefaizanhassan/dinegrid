#!/usr/bin/env node
// Starts the real stack for the end-to-end tests: a fresh local D1 (migrations applied),
// one Super Admin, and `wrangler dev` serving the Worker plus the built console on one
// origin. Run by Playwright's webServer; the console and then the guest app must be built
// first (`pnpm e2e` does).
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const api = resolve(here, '../../api');
const state = resolve(here, '../.e2e-state');
const port = process.env.E2E_PORT ?? '8788';
const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };

if (!existsSync(resolve(here, '../dist/index.html'))) {
  console.error('error: build the console first (pnpm --filter @dinegrid/console build)');
  process.exit(1);
}
if (!existsSync(resolve(here, '../dist/g/index.html'))) {
  console.error('error: the guest app is missing from the build (pnpm build builds both)');
  process.exit(1);
}

rmSync(state, { recursive: true, force: true });
const run = (cmd, args, extra = {}) =>
  execFileSync(cmd, args, { cwd: api, stdio: 'inherit', env: { ...env, ...extra } });

run('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state]);
run(
  'node',
  [
    'scripts/create-super-admin.mjs',
    '--email',
    process.env.E2E_ADMIN_EMAIL ?? 'admin@e2e.dinegrid.test',
    '--name',
    'E2E Admin',
    '--persist-to',
    state,
  ],
  { SUPER_ADMIN_PASSWORD: process.env.E2E_ADMIN_PASSWORD ?? 'e2e-admin-password' },
);

const child = spawn(
  'npx',
  [
    'wrangler',
    'dev',
    '--port',
    port,
    '--ip',
    '127.0.0.1',
    '--persist-to',
    state,
    '--var',
    'APP_ENV:local',
    '--var',
    'REGISTRATION_REQUIRES_APPROVAL:true',
    '--var',
    'OTP_PROVIDER:dev',
    // A throwaway key made for this run only, so connection secrets can be stored.
    '--var',
    `PAYMENT_CREDENTIALS_KEY:${randomBytes(32).toString('base64')}`,
    '--show-interactive-dev-session=false',
  ],
  { cwd: api, stdio: 'inherit', env },
);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => process.exit(code ?? 0));
