# Cross-Cutting Security, Platform and Integrity Audit

**Audit date:** 2026-12-22

## 1. Previously critical findings — current status

| Prior finding | Status now | Evidence |
|---|---|---|
| OTP leaked codes in all modes and used `Math.random` | Fixed | `auth.ts` uses `crypto.randomInt`, returns `devCode` only when `NODE_ENV !== production`; tests in `tests/p2-security.test.ts` |
| OTP verify bypassed 2FA | Fixed | TOTP/recovery verification required when `two_factor_enabled`; `p2-security` test |
| No durable auth rate limits / failure audit | Fixed | DB-backed `rateLimit` (`rate_limits` table, migration 015) with login/OTP/invite limits and `auth.*` audit events; `p5-hardening` tests |
| `APP_SECRET` fallback constant | Fixed in production | `crypto.ts` throws when production and secret < 16 chars; dev fallback remains for local |
| `GET /settings` leaked secrets without permission | Fixed | Permission check + redaction for non-owners; `p2-security` / `p5-hardening` tests |
| Default payment webhook secret | Fixed | Per-tenant secret required, request rejected if unset (`billing.ts`); HMAC verified |
| Uploads accepted active content, served publicly | Fixed | Magic-byte raster-only validation, `files` table, same-tenant auth + HMAC signature, `nosniff`/sandbox CSP headers; `p2-security` test |
| Tenant could trigger whole-DB backups | Fixed (platform-only) | `requirePlatformAdmin` on both backup routes; `p2-security` test |
| Client-supplied prices / custom lines without approval | Fixed | Server-derived prices, custom lines require `allowCustomLines` + owner/manager PIN + audit; `p2-security` test |
| Low-stock alert inverted / negative stock hidden | Fixed | Crossing check and visible negative balances; `p2-security` test |
| `outletId=all` open to any report role | Fixed | Owner/manager restricted; `p2-security` test |

No open Critical finding remains in the checked areas.

## 2. Open High findings

### H-01 — Public write endpoints have no abuse controls
- **Where:** `src/server/routes/public.ts` (cart, orders, feedback, leads, reservations, assistant).
- **Issue:** No `rateLimit`, CAPTCHA, or origin/device check on anonymous writes; only auth endpoints are limited.
- **Impact:** Spam orders/carts, lead and reservation flooding, stock/kitchen noise, AI quota burn.
- **Fix:** Per-IP + per-phone/per-token DB rate limits, CAPTCHA on feedback/leads/reservations, and order/cart throttles by table session.

### H-02 — Payment webhook replay protection and provider gap
- **Where:** `src/server/routes/billing.ts` `/webhooks/payments/:gateway`.
- **Issue:** HMAC is verified, but there is no timestamp/nonce window or persisted event ID dedupe; the gateway itself is a mock adapter.
- **Impact:** Replay of a valid signed body can re-trigger processing (partially mitigated by payment status checks); no real money movement is integrated.
- **Fix:** Verify timestamp + nonce, store processed event IDs uniquely, add a real PSP adapter behind the provider interface.

### H-03 — Secrets at rest and local fallback
- **Where:** `src/lib/crypto.ts`, `users.two_factor_secret`, `otp_codes.code_hash`.
- **Issue:** TOTP secrets are plaintext in SQLite; `APP_SECRET` falls back to a known constant outside production.
- **Impact:** DB read yields 2FA seeds; misconfigured staging/preview can run with the fallback secret and predictable signing.
- **Fix:** Encrypt TOTP secrets with a keyed cipher (AES-GCM/KMS), require an explicit `ALLOW_INSECURE_LOCAL` flag for fallbacks, rotate secrets.

### H-04 — Missing product surfaces from `docs/06-ux-screens.md`
- **Where:** UI pages under `src/app/`.
- **Issue:** No diner storefront/menu/cart/checkout/order-status/booking pages, no directory page, no waiter-specific surface beyond responsive workspace, no stripe/blog/about/legal pages, no i18n.
- **Impact:** Restaurants cannot hand a QR to diners despite complete public APIs; marketing site is home-only.
- **Fix:** Build diner storefront from `public.ts`, directory page from `directory.ts`, legal/about pages, and translation catalogs.

### H-05 — No workers, scheduler or realtime
- **Where:** `print_jobs`, `ai_jobs`, `carts`, `otp_codes`, `sessions`, `subscriptions`, `reservations`.
- **Issue:** Print jobs are never dispatched, AI jobs never run asynchronously, and there are no timers for cart/OTP/session cleanup, renewal/dunning, reminders or scheduled backups. Kitchen/order screens poll.
- **Impact:** Printing depends on manual API calls; stale carts/sessions accumulate; subscriptions do not renew or lapse automatically; KDS latency and load grow with polling.
- **Fix:** Add a job runner/queue + cron (or SQLite-backed worker), SSE/WebSocket channel for KDS/order events, and cleanup jobs.

### H-06 — GST and credit-note integrity
- **Where:** `src/server/services/orders.ts`, `src/server/services/billing.ts`, `src/server/routes/notes.ts`, `src/server/services/reports.ts`.
- **Issue:** Order flow always sets `interState: false`; buyer GSTIN/place of supply not validated; `credit_debit_notes` stores `tax_paise = 0` and is not included in GST reports; legacy `credit_notes` and new notes coexist; no GSTR export; UTC date boundaries.
- **Impact:** Incorrect IGST for inter-state sales, unreconciled tax reports, filing gaps.
- **Fix:** Derive place of supply from outlet/buyer with GSTIN validation, unify note tables, include notes in GST reports, add GSTR-1/3B export, use outlet timezone.

### H-07 — Offline POS is not implemented client-side
- **Where:** `public/sw.js`, `src/app/offline`, client components.
- **Issue:** Service worker caches shell/static assets and shows an offline page but does not cache data or queue mutations; no pending-count/connection state per `docs/06`.
- **Impact:** The product cannot take orders or payments during network loss, despite server sync endpoints.
- **Fix:** IndexedDB outbox + sync replay against `sync` endpoints, connection banner with pending count, conflict resolution UI.

## 3. Open Medium findings

| ID | Finding | Where | Impact / fix |
|---|---|---|---|
| M-01 | Membership is restaurant-level; invited outlet not enforced after acceptance | `src/lib/schema.ts`, `auth.ts`, `admin.ts` | Members can switch to any outlet; enforce outlet scope per membership or add `membership_outlets` |
| M-02 | Coupon max-use race and no per-customer limit | `src/server/routes/crm.ts` | Concurrent redemptions can exceed `max_uses`; use atomic conditional update / unique redemption index |
| M-03 | No customer data export/erasure or retention | `crm.ts`, schema | Privacy rights gap; add anonymization/export, retention and consent audit |
| M-04 | Unencrypted whole-DB backup, no restore test | `admin.ts` backups | Data exposure and unverified recovery; encrypt, store offsite, schedule, test restore |
| M-05 | Delivery proof `fileUrl` not validated against uploaded signed files | `orders.ts` | Arbitrary links accepted as proof; validate against `files` + tenant + signature |
| M-06 | Modifier group min/max rules not enforced in order resolution | `services/orders.ts` | Invalid combinations accepted; enforce selection constraints server-side |
| M-07 | Batches not consumed FIFO/expiry; batch qty drifts from ingredient stock | `services/inventory.ts` | Stock valuation/wastage inaccuracy; implement FIFO consumption and reversal |
| M-08 | No request IDs, structured logs, metrics/tracing, error tracking | `src/server/*`, `src/app/api` | Hard to diagnose incidents; add correlation IDs and observability |
| M-09 | Sparse FK constraints (8 `REFERENCES` across 85 tables), migrations without rollback/checksum tests | `src/lib/schema.ts`, migrations | Orphan rows on deletes; add FKs/indexes and migration tests |
| M-10 | Audit gaps: file access not audited; audit log not tamper-evident; approval workflow derived from audit | `admin.ts`, `admin.ts` approvals | Insufficient forensics/loss control; add access audit, hash chain, first-class approvals |

Additional medium items:
- No rate limit on PIN verify beyond generic limits; lockout risk for another manager's PIN.
- Public reservation table/time-slot conflict not validated beyond capacity; no waitlist/reminders.
- AI provider is deterministic local; no PII redaction, moderation or prompt-injection controls.
- Loyalty tiers have no downgrade/expiry policy.
- Reservations and reports use UTC dates instead of outlet timezone.

## 4. Open Low findings

| ID | Finding |
|---|---|
| L-01 | No `/robots.txt`; sitemap only via API route, not root convention |
| L-02 | No JSON-LD/structured data for restaurants/plans; no legal/about/blog pages |
| L-03 | No i18n catalogs (English/Hindi) despite docs/06 |
| L-04 | No scheduled cleanup for expired sessions, OTPs, idempotency keys, stale carts |
| L-05 | No device management/revocation for offline sync clients; no load/security test suite |

## 5. Controls that are in place

- Security headers and CSP configured in `next.config.ts` (`X-Content-Type-Options`, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy, HSTS, CSP with `frame-ancestors 'none'`).
- Session cookies HttpOnly/SameSite with `Secure` when `COOKIE_SECURE=1`.
- Tenant scoping via `authorize()` on tenant routes; platform routes guarded by `requirePlatformAdmin`; regression tests cover platform and settings boundaries.
- Money stored in integer paise; tax rates read from settings/configuration; idempotency keys stored with request hash and replay handling.
- Writes for menu/price, bills, payments, refunds, voids, inventory, CRM, reservations, platform, staff and settings write to `audit_log`.
- PWA service worker never caches `/api/` responses.
- `tests/p2-security.test.ts`, `tests/p5-hardening.test.ts`, `tests/p2-floor-ops.test.ts` cover the hardened paths.

## 6. Testing and release posture

- Vitest: 15 files / 89 tests passing; Playwright: 9 tests passing (visibility flows, a11y/performance, offline/PWA).
- Coverage is strongest on auth/security/floor-ops/platform flows; missing: exhaustive per-endpoint cross-tenant isolation, load/performance, real-provider contract tests, restore drill, browser E2E for diner/offline POS (unbuilt).
- CI, Dockerfile, compose and deployment runbook exist; no automated backup/restore, monitoring/alerting or error tracking.
