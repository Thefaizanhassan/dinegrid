# DineGrid

Multi-tenant restaurant management, POS, QR ordering and billing SaaS, built on Cloudflare (Workers, D1, R2, KV, Durable Objects, Queues).

**Status:** Phase 1 (SaaS foundation) complete — see the [checklist](docs/checklist.md).

- [Architecture & development plan](docs/architecture.md)
- [Implementation checklist](docs/checklist.md)
- [Technical decision record](docs/decisions.md)
- [Database: migrations & rollback](docs/database.md)

## Repository layout

```
apps/api          Cloudflare Worker (Hono) — the backend API; also serves the built console
apps/console      Restaurant & Super Admin console (React + Vite), Playwright E2E tests
packages/shared   Code shared by the API and frontends: API types, schemas, error codes, money helpers
docs/             Architecture, checklist, decisions
```

`apps/guest` (QR ordering) is added in a later phase.

## Getting started

Requirements: Node.js 22.12+ and pnpm 10 (`corepack enable` installs the pinned version).

```bash
pnpm install
```

```bash
pnpm --filter @dinegrid/api dev
```

Before the first run, create the local database:

```bash
pnpm --filter @dinegrid/api db:migrate:local
```

The API then answers at <http://localhost:8787/api/v1/health> (and `/api/v1/health/ready` checks the database). No Cloudflare account is needed for local development.

API endpoints are listed in the [checklist](docs/checklist.md#api-endpoints).

`pnpm dev` runs with `APP_ENV=local`, which lets sign-up work without Turnstile. To test Turnstile locally, put Cloudflare's test secret in `apps/api/.dev.vars` (git-ignored):

```
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
```

The committed `wrangler.jsonc` values are the production defaults; see `docs/decisions.md` D-036.

### Console

With the API running (`pnpm --filter @dinegrid/api dev`), start the console with hot reload:

```bash
pnpm --filter @dinegrid/console dev
```

Open <http://localhost:5173>; Vite forwards `/api` to the API on port 8787. To try the production layout (console and API on one origin), build the console and open <http://localhost:8787>:

```bash
pnpm --filter @dinegrid/console build
```

The Turnstile widget appears on sign-up only when `VITE_TURNSTILE_SITE_KEY` is set at build time (see `apps/console/.env.example`); the site key is public, the secret stays a Worker secret.

### End-to-end tests

```bash
pnpm --filter @dinegrid/console e2e
```

Builds the console, starts `wrangler dev` on port 8788 with a fresh local database (state in `apps/console/.e2e-state/`, git-ignored) and a test Super Admin, and runs the Playwright journey in Chromium. On a machine without Playwright's Chromium, install it once with `pnpm --filter @dinegrid/console exec playwright install chromium`.

### Create the first Super Admin

```bash
SUPER_ADMIN_PASSWORD='choose a long password' pnpm --filter @dinegrid/api create-super-admin --email admin@example.com --name "Platform Admin"
```

Add `--remote` to write to the deployed database (after `wrangler login`), or `--persist-to <dir>` for a local database kept elsewhere. To make an existing account a Super Admin, use `--email … --promote` (its password is not changed). Without `SUPER_ADMIN_PASSWORD` the script reads the password from standard input.

## Checks

```bash
pnpm check
```

Runs typecheck, lint, format check, the schema drift check and unit/integration tests (the same steps as the CI `check` job; CI also runs the end-to-end tests). Tests run inside the real Workers runtime (`workerd`) via `@cloudflare/vitest-plugin`.
