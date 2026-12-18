#!/usr/bin/env node
// Local development server (docs/local-demo.md).
//
//   pnpm dev        the API, serving the built console and guest app over HTTPS on this
//                   computer's network address (port 8787)
//   pnpm dev:all    the same, plus the console (:5173) and guest (:5174) dev servers with hot
//                   reload, and the guest app rebuilt on every change so phones see it too
//
// Why HTTPS on the network address: a phone cannot open `localhost` (that is the phone
// itself), and the sign-in and guest cookies are `__Host-` cookies, which browsers keep only
// over HTTPS (or on localhost). So the Worker listens on every interface over HTTPS and
// `GUEST_BASE_URL` is set to this computer's network address: every QR code the console makes
// opens on a phone on the same Wi-Fi, wherever the console itself was opened. The certificate
// is Wrangler's self-signed one: each browser warns once.
//
// The QR address `/t/<token>` is answered by the Worker with the built guest app
// (apps/console/dist/g). A missing or out-of-date build is what makes a scanned code show
// "The menu cannot be shown right now", so this builds both apps first whenever a source
// file is newer than the build. Flags: --build (always build), --no-build (never),
// --host <address> (the address printed in QR codes, e.g. a hostname on your network).
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8787;
const GUEST_PAGE = join(ROOT, 'apps/console/dist/g/index.html');
const CONSOLE_PAGE = join(ROOT, 'apps/console/dist/index.html');
const GUEST_MARKER = '<meta name="dinegrid-app" content="guest"';
const SOURCES = [
  'apps/console/src',
  'apps/console/public',
  'apps/console/index.html',
  'apps/guest/src',
  'apps/guest/public',
  'apps/guest/index.html',
  'packages/shared/src',
];

const args = process.argv.slice(2);
const mode = args[0] === 'all' ? 'all' : 'api';
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

/** Private IPv4 addresses first (home and office Wi-Fi), then any other external one. */
function lanAddress(interfaces = networkInterfaces()) {
  const all = Object.values(interfaces)
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
  const rank = (ip) =>
    ip.startsWith('192.168.')
      ? 0
      : ip.startsWith('10.')
        ? 1
        : /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
          ? 2
          : 3;
  return all.sort((a, b) => rank(a) - rank(b))[0];
}

function newestTime(path) {
  const full = join(ROOT, path);
  if (!existsSync(full)) return 0;
  const stat = statSync(full);
  if (!stat.isDirectory()) return stat.mtimeMs;
  let newest = 0;
  for (const entry of readdirSync(full)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    newest = Math.max(newest, newestTime(join(path, entry)));
  }
  return newest;
}

/** Why the built apps cannot be used as they are, or null when they are current. */
function buildProblem() {
  if (!existsSync(CONSOLE_PAGE)) return 'the console has not been built';
  if (!existsSync(GUEST_PAGE)) return 'the guest app has not been built';
  if (!readFileSync(GUEST_PAGE, 'utf8').includes(GUEST_MARKER)) return 'the guest build is old';
  const built = Math.min(statSync(GUEST_PAGE).mtimeMs, statSync(CONSOLE_PAGE).mtimeMs);
  const changed = Math.max(...SOURCES.map(newestTime));
  return changed > built ? 'source files changed since the last build' : null;
}

const children = [];
function start(command, commandArgs, { wait = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, {
      cwd: ROOT,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (!wait) children.push(child);
    child.on('exit', (code) => {
      if (wait)
        return code === 0 ? resolve() : reject(new Error(`${commandArgs.join(' ')} failed`));
      // One part of the dev server stopped: stop the others too.
      for (const other of children) if (other !== child) other.kill();
      process.exit(code ?? 0);
    });
    if (!wait) resolve();
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    for (const child of children) child.kill(signal);
    process.exit(0);
  });
}

const problem = flag('--no-build') ? null : flag('--build') ? 'asked to build' : buildProblem();
if (problem) {
  console.log(`\nBuilding the console and the guest app (${problem})…\n`);
  await start('pnpm', ['build'], { wait: true });
} else if (flag('--no-build') && buildProblem()) {
  console.warn(`\nWarning: ${buildProblem()}; scanned QR codes may show an old menu.\n`);
}

const host = option('--host') ?? lanAddress();
const base = host ? `https://${host}:${PORT}` : `https://localhost:${PORT}`;
console.log('\nDineGrid is running:');
console.log(`  On this computer:          https://localhost:${PORT}`);
if (host) console.log(`  On phones on the same Wi-Fi: ${base}  (QR codes point here)`);
else
  console.log(
    '  No network address found: connect to Wi-Fi so phones can scan the QR codes, then restart.',
  );
if (mode === 'all') console.log('  Console with hot reload:   http://localhost:5173');
console.log(
  'The certificate is self-signed: each browser warns once; continue to the site.\n' +
    'Demo accounts: pnpm seed:demo (docs/local-demo.md).\n',
);

await start('pnpm', [
  '--filter',
  '@dinegrid/api',
  'exec',
  'wrangler',
  'dev',
  '--ip',
  '0.0.0.0',
  '--port',
  String(PORT),
  '--local-protocol',
  'https',
  '--var',
  'APP_ENV:local',
  '--var',
  'OTP_PROVIDER:dev',
  '--var',
  'ALLOWED_ORIGINS:http://localhost:5173,http://localhost:5174',
  '--var',
  `GUEST_BASE_URL:${base}`,
]);

if (mode === 'all') {
  await start('pnpm', ['--filter', '@dinegrid/console', 'exec', 'vite']);
  await start('pnpm', ['--filter', '@dinegrid/guest', 'exec', 'vite']);
  // Phones open the Worker, which serves the built guest app: keep that build current.
  await start('pnpm', ['--filter', '@dinegrid/guest', 'exec', 'vite', 'build', '--watch']);
}
