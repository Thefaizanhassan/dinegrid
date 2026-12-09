# Technical Decision Record

Lightweight log of architectural decisions. Each entry has a status: **Accepted** (in force), **Proposed** (recommended, awaiting owner approval), or **Superseded**.
To change a decision, add a new entry that supersedes it instead of editing the old one.

| ID | Date | Decision | Status |
|---|---|---|---|
| D-001 | 2026-12-09 | pnpm monorepo: `apps/api`, `apps/console`, `apps/guest`, `packages/shared` | Accepted |
| D-002 | 2026-12-09 | Hono on Cloudflare Workers for the API | Accepted |
| D-003 | 2026-12-09 | Single shared D1 database, row-level `tenant_id` scoping enforced in repositories; control-plane and tenant-data tables kept logically separate | Accepted |
| D-004 | 2026-12-09 | Drizzle ORM for schema and queries; SQL migrations applied with `wrangler d1 migrations apply`; generated SQL reviewed by hand | Accepted |
| D-005 | 2026-12-09 | IDs: TEXT UUIDv7. Time: INTEGER epoch ms UTC. Money: INTEGER minor units. Rates: INTEGER basis points | Accepted |
| D-006 | 2026-12-09 | Staff auth: opaque session token in HttpOnly cookie, hashed in D1; PBKDF2-SHA256 via WebCrypto | Accepted |
| D-007 | 2026-12-09 | Active tenant held in the server-side session, never taken from request input; branch ids in routes always verified | Accepted |
| D-008 | 2026-12-09 | Guest carts on the device; server re-prices and snapshots at order placement | Accepted |
| D-009 | 2026-12-09 | D1 is the source of truth; Durable Objects (`BranchHub`, `DiningSessionHub`) only fan out and coordinate; transactional outbox guarantees delivery | Accepted |
| D-010 | 2026-12-09 | Zod schemas shared between API and frontends via `packages/shared` | Accepted |
| D-011 | 2026-12-09 | Two frontends: `console` (all staff + super admin) and `guest` (QR menu) | Accepted |
| D-012 | 2026-12-09 | Same-origin deployment: Worker serves `/api/*` and static assets | Accepted |
| D-013 | 2026-12-09 | Testing: Vitest inside `workerd` with local D1; Playwright for E2E; mandatory tenant-isolation suite per module | Accepted |
| D-014 | 2026-12-09 | Tenant = one restaurant business; multi-brand groups use multiple tenants | Accepted (assumption) |
| D-015 | 2026-12-09 | GSTIN and invoice number series are per branch, per financial year | Accepted (assumption) |
| D-016 | 2026-12-09 | Each restaurant connects its own payment gateway account; DineGrid does not hold restaurant funds | **Proposed** — confirm before Phase 4 |
| D-017 | 2026-12-09 | POS is online-first; offline mode decided separately in Phase 4 | **Proposed** — confirm before Phase 4 |
| D-018 | 2026-12-09 | Exactly three subscription plans at launch (Starter, Professional, Enterprise). Prices, limits and trial length are database rows the Super Admin edits, not code | Accepted (owner requirement) |
| D-019 | 2026-12-09 | Waiter assignments are per table, append-only history, one active waiter per table, many tables per waiter; handover = release + insert in one batch; immediate (no accept step) | Accepted (owner requirement; "immediate" is an assumption) |
| D-020 | 2026-12-09 | Pin TypeScript 6.0.x: typescript-eslint does not yet support TypeScript 7 (peer range `<6.1.0`) | Accepted |

## Rationale notes

**D-003 — shared D1 vs. database-per-tenant.** One database keeps migrations, platform reporting and onboarding simple at launch. The costs: one writer queue and a 10 GB cap shared by all tenants. All tenant data access goes through a `TenantDb` accessor, so a large tenant can later move to its own D1 database without changing services. Revisit when the database passes ~50% of its size limit or write latency on order placement degrades in benchmarks.

**D-004 — Drizzle vs. raw SQL.** Drizzle supports D1 and D1 `batch()`, gives typed rows, and emits plain SQL migrations that Wrangler can apply. It does **not** enforce tenant scoping by itself; that is the repository layer's job (D-003, D-007).

**D-006 — PBKDF2.** Argon2/bcrypt in JavaScript are CPU-heavy under Workers limits. WebCrypto PBKDF2 is native. Hash parameters are stored with each hash so the algorithm can be upgraded on next login.

**D-008 — client-side carts.** This avoids a D1 write per cart change, which matters on a single-writer database. The trade-off: no abandoned-cart analytics. Server-side carts can be added later if needed.

**D-016 — funds flow.** If DineGrid collected payments on behalf of restaurants, it could fall under RBI payment-aggregator rules. Tenant-owned gateway accounts avoid that. The owner must confirm.
