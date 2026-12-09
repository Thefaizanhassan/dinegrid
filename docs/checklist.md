# Implementation Checklist

Updated after every completed task. A feature is checked only when its backend, database, frontend (where applicable), business logic and tests are all working.

Legend: `[x]` done · `[ ]` pending · `[~]` in progress

## Phase 0 — Project Analysis & Architecture ✅

- [x] Inspect existing project (repository empty)
- [x] Requirements summary
- [x] Technical dependencies
- [x] Cloudflare architecture
- [x] Technology stack
- [x] Tenant model
- [x] Initial ER diagram (Phase 1 detailed, Phase 2 preview)
- [x] Authentication & authorization design
- [x] API structure
- [x] Folder structure
- [x] Module breakdown
- [x] Development roadmap (Phase 1 task sequence)
- [x] Third-party integrations
- [x] Cloudflare resources & configuration
- [x] Testing strategy
- [x] Risks & limitations

## Phase 1 — SaaS Foundation

- [x] 1.1 Monorepo scaffold, Hono health endpoint, test harness
- [x] 1.2 Core libs (errors, envelope, request id, UUIDv7, money, time)
- [x] 1.3 D1 + Drizzle + migration workflow; first migration
- [ ] 1.4 Password hashing, sessions, login/logout/me
- [ ] 1.5 Restaurant registration (+ Turnstile)
- [ ] 1.6 Tenant context middleware, TenantDb, isolation suite
- [ ] 1.7 Branches CRUD
- [ ] 1.8 Memberships, staff invites, roles, `authorize()`
- [ ] 1.9 Platform admin foundation + audit log
- [ ] 1.10 The three plans (Starter, Professional, Enterprise), subscriptions, entitlements
- [ ] 1.11 Restaurant profile & branding (R2)
- [ ] 1.12 Console app screens for Phase 1 + E2E

## Owner requirements captured for later phases

- [ ] Waiter table assignments: one active waiter per table, many tables per waiter, handover history (schema + API in Phase 2, M11; design in `architecture.md` §7.4)
- [ ] Waiter interface: my tables, live updates, hand over one or all tables (Phase 3, M19)

## Phases 2–8

Not started. Broken into tasks when each phase begins (see `architecture.md` §12).

---

## Registries

### Database migrations
| File | Creates | Task |
|---|---|---|
| `apps/api/migrations/0000_init.sql` | `tenants` (unique slug, CHECKs on slug/status/currency/name/timestamps), `users` (unique lower-case email, CHECKs on email/phone/name/role/status/timestamps) | 1.3 |

Workflow, rules and rollback strategy: [`database.md`](./database.md).

### API endpoints
| Method | Path | Auth | Task |
|---|---|---|---|
| GET | `/api/v1/health` | Public | 1.1 |
| GET | `/api/v1/health/ready` (D1 reachable → 200, else 503) | Public | 1.3 |
| * | any unknown route → JSON `404 NOT_FOUND` | — | 1.1 |

Every response carries a server-generated `X-Request-Id`; error bodies repeat it as `error.requestId` (1.2).

Error code → HTTP status: `BAD_REQUEST` 400, `VALIDATION_FAILED` 422, `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `PAYLOAD_TOO_LARGE` 413, `RATE_LIMITED` 429 (+ `Retry-After`), `INTERNAL_ERROR` 500, `SERVICE_UNAVAILABLE` 503.

### Frontend components / screens
_None yet._

### Services & functions
| Item | Location | Task |
|---|---|---|
| `createApp()` — Hono app, route mounting, JSON 404/500 handlers | `apps/api/src/app.ts` | 1.1 |
| `healthRoutes` | `apps/api/src/modules/health/routes.ts` | 1.1 |
| API envelope types `ApiResponse`, `ApiSuccess`, `ApiFailure`, `ErrorCode` list, `FieldIssue` | `packages/shared/src/api.ts` | 1.2 |
| Money: `percentOf`, `multiplyMinor`, `sumMinor`, `roundToNearest`, `allocate`, `assertMinorUnits`, `assertBasisPoints`, `CURRENCY_MINOR_DIGITS` | `packages/shared/src/money.ts` | 1.2 |
| `AppError`, `errors.*` constructors, `STATUS_BY_CODE` | `apps/api/src/lib/errors.ts` | 1.2 |
| `ok()`, `created()`, `fail()` response helpers | `apps/api/src/lib/response.ts` | 1.2 |
| `newId()` UUIDv7, `createUuidV7Generator`, `isUuid`, `isUuidV7`, `uuidV7Timestamp` | `apps/api/src/lib/id.ts` | 1.2 |
| `Clock`, `systemClock`, duration constants, `toIsoString`, `isEpochMs` | `apps/api/src/lib/time.ts` | 1.2 |
| `log()` structured logger, `serializeError` | `apps/api/src/lib/log.ts` | 1.2 |
| `requestIdMiddleware` (server-generated `X-Request-Id`) | `apps/api/src/middleware/request-id.ts` | 1.2 |
| `errorHandler`, `notFoundHandler` | `apps/api/src/middleware/error-handler.ts` | 1.2 |
| Test helper `manualClock` | `apps/api/test/helpers/clock.ts` | 1.2 |
| Tenant/user enums, slug rules (`isValidSlug`), `DEFAULT_TIMEZONE` | `packages/shared/src/platform.ts` | 1.3 |
| Drizzle schema `tenants`, `users` + types; column helpers `idColumn`, `timestamps`, `col`, `inList` | `apps/api/src/db/schema/` | 1.3 |
| `createDb()` D1 client | `apps/api/src/db/client.ts` | 1.3 |
| `constraintViolation()`, `isUniqueViolation()` | `apps/api/src/db/errors.ts` | 1.3 |
| Test factories `tenantRow`, `userRow`; migration setup `test/apply-migrations.ts` | `apps/api/test/` | 1.3 |
| Schema drift check | `apps/api/scripts/check-migrations.mjs` (`pnpm db:check`) | 1.3 |

### Tests
| Suite | Tests | Runs in | Task |
|---|---|---|---|
| `apps/api/src/modules/health/health.test.ts` | 3 (health 200 + request id, wrong method 404, unknown route JSON 404) | workerd | 1.1, 1.2 |
| `packages/shared/src/money.test.ts` | 27 (rounding, float-trap regressions, overflow, allocation invariants) | Node | 1.2 |
| `packages/shared/src/api.test.ts` | 2 | Node | 1.2 |
| `apps/api/src/lib/id.test.ts` | 10 (format, ordering within 1 ms, overflow, clock skew, bit layout, bounds) | workerd | 1.2 |
| `apps/api/src/lib/time.test.ts` | 4 | workerd | 1.2 |
| `apps/api/src/lib/errors.test.ts` | 4 | workerd | 1.2 |
| `apps/api/src/middleware/error-handler.test.ts` | 13 (request id, envelopes, 4xx/5xx mapping, no leakage, logging) | workerd | 1.2 |
| `packages/shared/src/platform.test.ts` | 14 (slug rules) | Node | 1.3 |
| `apps/api/src/db/migrations.test.ts` | 5 (recorded migrations, columns, indexes, FK enforcement) | workerd | 1.3 |
| `apps/api/src/db/schema/platform.test.ts` | 36 (round-trips, unique, every CHECK, slug parity with `isValidSlug`, batch atomicity) | workerd | 1.3 |
| `apps/api/src/db/errors.test.ts` | 9 | workerd | 1.3 |
| `health.test.ts` readiness | +2 (ready 200, D1 failure 503 without leaking) | workerd | 1.3 |
| **Total** | **129** (43 shared, 86 api) | | |

### External integrations
| Integration | Status |
|---|---|
| Cloudflare account (Workers Paid) | Not configured |
| Turnstile | Not configured |
| Payment gateway | Not selected |
| SMS / OTP (DLT registration) | Not selected |
| WhatsApp | Not selected |
| Email | Not selected |

### Tooling
| Tool | Version | Notes |
|---|---|---|
| Node.js | ≥ 22.12 (`.nvmrc` = 22) | required by Hono 5 |
| pnpm | 10.28.0 | pinned via `packageManager` |
| TypeScript | 6.0.x | not 7: see D-020 |
| Hono | 5.x | |
| Wrangler | 4.x | |
| Vitest + `@cloudflare/vitest-plugin` | 5.x / 1.x | |
| ESLint + typescript-eslint, Prettier | 10.x / 8.x, 3.x | |
| Drizzle ORM / drizzle-kit | 0.45.x / 0.31.x | stable line; 1.0 is still RC (D-028) |
| CI | GitHub Actions `.github/workflows/ci.yml` | typecheck, lint, format, schema drift, test |

### Inputs needed from the owner
- Prices (monthly / quarterly / yearly) and limits (branches, staff, tables, orders, storage, feature flags) for Starter, Professional and Enterprise. Needed by Task 1.10. If they are not ready by then, the seed values are marked as placeholders and the Super Admin can change them later without a code change.

### Open decisions awaiting the owner
- D-016 Payment funds flow (before Phase 4)
- D-017 Offline POS (before Phase 4)
