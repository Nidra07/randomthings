# Repository Audit Overview

**Audit date:** 2026-12-22
**Scope:** Entire `randomthings` restaurant SaaS repository (`src/`, `docs/`, `modules/`, `tests/`, `e2e/`, config, deployment files).
**Codebase snapshot:**
- 226 API route declarations in 15 route modules (`src/server/routes/`), including 28 public route declarations.
- 85 domain SQLite tables (66 in `src/lib/schema.ts` + 19 added by migrations 001–015) plus `schema_migrations`.
- 40 Next.js App Router page files: marketing (`/`), auth (`/login`, `/signup`, `/platform/login`, `/invite/[token]`), staff workspace (`/app`, `/app/tables`, `/app/orders`, `/app/kitchen`, `/app/menu`, `/app/stock`, `/app/team`, `/app/guests`, `/app/settings`, `/kds/link/[token]`, `/offline`), platform console (`/platform` and 9 sub-pages), and alias routes for backend concepts.
- 15 Vitest integration suites (89 tests) and 9 Playwright E2E tests (flows, a11y/performance, offline/PWA).
- PWA manifest/service worker/offline page, Dockerfile, docker-compose, GitHub Actions CI, deployment runbook.

## Executive summary

The P0 security and integrity findings from the 2026-12-21 audit are now fixed in code and covered by regression tests: OTP uses `crypto.randomInt`, `devCode` is returned only outside production, 2FA is enforced on OTP verify, login/OTP/invitation rate limits are stored in SQLite and survive restarts, `APP_SECRET` is required in production, settings are permission-checked and redacted for non-owners, uploads are magic-byte validated and served only via authenticated same-tenant HMAC-signed URLs, backups are platform-admin only, idempotency is atomic, item prices are server-derived, custom lines require owner/manager PIN approval, and outlet-wide views are restricted.

The three product surfaces now exist and run on the real API: marketing home with live pricing, the staff workspace (overview, tables/ordering, kitchen display, billing/payments, menu, stock, team, guests/reservations, settings) and the SaaS control plane (tenants, plans, flags, announcements, expenses, activity). The backend covers all 18 business modules at least partially.

Remaining material gaps are now mostly product-completeness and operational-readiness issues rather than tenant-isolation or auth bypasses:
1. **No production integrations**: payments gateway, SMS/OTP delivery, campaign messaging and AI provider are local/mock adapters; print jobs have no dispatcher/worker.
2. **No background work or realtime**: no scheduler/worker for print jobs, AI jobs, subscription renewal/dunning, cart/OTP/session cleanup, reminders, backups or reports; KDS/orders rely on client polling.
3. **Diner storefront UI is missing**: the public menu/cart/order/reservation APIs exist, but no diner-facing page consumes them. The public directory also has no page (alias points to `/`), and docs/06 specifies blog/about/legal pages and i18n that do not exist.
4. **Offline POS is not implemented client-side**: the service worker caches the shell/static assets and serves an offline page but does not queue orders/payments or show a pending-sync state.
5. **Financial integrity gaps**: inter-state GST is never derived on the order path, two parallel credit-note systems exist and only one feeds reports, GSTR filing packs are absent, and batches are not consumed FIFO.
6. **Abuse controls on public endpoints**: public cart/order/feedback/lead/reservation/assistant routes have no rate limiting or CAPTCHA.
7. **Privacy/observability**: no customer export/erasure endpoints, unencrypted whole-DB backups, no request IDs/metrics/error tracking, sparse foreign keys.

## Counts summary

| Area | Result |
|---|---|
| Modules M01–M18 | 0 Missing, 18 Partial, 0 fully production-complete |
| API routes | 226 declarations, 15 modules |
| Domain tables | 85 (+ `schema_migrations`) |
| Migrations | 15 |
| UI pages | 40 page files across marketing, auth, staff, platform, aliases |
| Vitest suites | 15 files / 89 tests passing |
| Playwright E2E | 9 tests passing |
| Open Critical findings | 0 |
| Open High findings | 7 |
| Open Medium findings | 10 |
| Open Low findings | 5 |

## Finding index

- **Security / platform:** see `02-SECURITY-PLATFORM-AUDIT.md`.
- **Module status and gaps:** see `01-MODULE-AUDIT.md`.
- **Prioritized plan:** see `03-REMEDIATION-ROADMAP.md`.
- **Printable report:** `reports/codebase-audit.html`.

## What was verified this pass

- Static inspection of routes, services, schema/migrations, permissions, UI pages, service worker, config and tests.
- Route, table, page and test counts computed from source files.
- Previous findings re-checked against current code and the regression tests in `tests/p2-security.test.ts`, `tests/p5-hardening.test.ts`, `tests/p1-gaps.test.ts`, `tests/p2-floor-ops.test.ts`, `tests/p3-control-plane.test.ts` and `tests/p4-team-guests-settings.test.ts`.
- No source files were changed in this audit pass.

**Limits of this audit:** findings are based on code and documentation review, not a penetration test, load test or full manual walkthrough of every screen. External provider behavior (payment gateway, SMS, AI) could not be assessed because only local adapters exist.
