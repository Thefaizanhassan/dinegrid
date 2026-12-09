# DineGrid

Multi-tenant restaurant management, POS, QR ordering and billing SaaS, built on Cloudflare (Workers, D1, R2, KV, Durable Objects, Queues).

**Status:** Phase 1 in progress — see the [checklist](docs/checklist.md).

- [Architecture & development plan](docs/architecture.md)
- [Implementation checklist](docs/checklist.md)
- [Technical decision record](docs/decisions.md)
- [Database: migrations & rollback](docs/database.md)

## Repository layout

```
apps/api          Cloudflare Worker (Hono) — the backend API
packages/shared   Code shared by the API and frontends: API types, error codes, money helpers
docs/             Architecture, checklist, decisions
```

`apps/console` and `apps/guest` are added by the tasks that need them.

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

### Create the first Super Admin

```bash
SUPER_ADMIN_PASSWORD='choose a long password' pnpm --filter @dinegrid/api create-super-admin --email admin@example.com --name "Platform Admin"
```

Add `--remote` to write to the deployed database (after `wrangler login`). To make an existing account a Super Admin, use `--email … --promote` (its password is not changed). Without `SUPER_ADMIN_PASSWORD` the script reads the password from standard input.

## Checks

```bash
pnpm check
```

Runs typecheck, lint, format check, the schema drift check and tests (the same steps as CI). Tests run inside the real Workers runtime (`workerd`) via `@cloudflare/vitest-plugin`.
