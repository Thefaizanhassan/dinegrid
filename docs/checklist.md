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

- [ ] 1.1 Monorepo scaffold, Hono health endpoint, test harness
- [ ] 1.2 Core libs (errors, envelope, request id, UUIDv7, money, time)
- [ ] 1.3 D1 + Drizzle + migration workflow; first migration
- [ ] 1.4 Password hashing, sessions, login/logout/me
- [ ] 1.5 Restaurant registration (+ Turnstile)
- [ ] 1.6 Tenant context middleware, TenantDb, isolation suite
- [ ] 1.7 Branches CRUD
- [ ] 1.8 Memberships, staff invites, roles, `authorize()`
- [ ] 1.9 Platform admin foundation + audit log
- [ ] 1.10 Plans, subscriptions, entitlements
- [ ] 1.11 Restaurant profile & branding (R2)
- [ ] 1.12 Console app screens for Phase 1 + E2E

## Phases 2–8

Not started. Broken into tasks when each phase begins (see `architecture.md` §12).

---

## Registries

### Database migrations
_None yet._

### API endpoints
_None yet._

### Frontend components / screens
_None yet._

### Services & functions
_None yet._

### Tests
_None yet._

### External integrations
| Integration | Status |
|---|---|
| Cloudflare account (Workers Paid) | Not configured |
| Turnstile | Not configured |
| Payment gateway | Not selected |
| SMS / OTP (DLT registration) | Not selected |
| WhatsApp | Not selected |
| Email | Not selected |

### Open decisions awaiting the owner
- D-016 Payment funds flow (before Phase 4)
- D-017 Offline POS (before Phase 4)
