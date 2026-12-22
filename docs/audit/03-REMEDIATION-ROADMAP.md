# Audit Remediation Roadmap

**Status as of 2026-12-22.** The 2026-12-21 P0 security/integrity fixes are implemented and covered by tests (auth hardening, secret handling, upload/file safety, platform-only backups, atomic idempotency, server-derived pricing, inventory low-stock/negative visibility, outlet-all restrictions). The remaining plan is ordered by business risk.

## Now — High (before onboarding real restaurants)

1. **Public endpoint abuse controls (H-01)**
   - Add DB-backed per-IP/per-phone/per-table-session rate limits to cart, order, feedback, lead, reservation and assistant routes; CAPTCHA on feedback/leads/reservations.
2. **Payments production readiness (H-02)**
   - Add webhook timestamp + nonce and persisted event-ID dedupe; implement a real PSP adapter behind the provider interface with reconciliation tests.
3. **Secrets at rest (H-03)**
   - Encrypt `two_factor_secret`; require explicit local-only flag for dev fallbacks; document key rotation.
4. **Diner storefront and missing pages (H-04)**
   - Build diner menu/item/cart/checkout/order-status/assistance/booking UI on `public.ts`; directory page on `directory.ts`; about/legal pages; i18n catalogs (English first, then Hindi).
5. **Workers, scheduler and realtime (H-05)**
   - SQLite-backed job runner/cron for print dispatch, AI jobs, cart/OTP/session/idempotency cleanup, subscription renewal/dunning, reservation reminders, scheduled backups; SSE/WebSocket for KDS/order updates; replace polling.
6. **GST and notes integrity (H-06)**
   - Derive place of supply and validate buyer GSTIN; unify `credit_notes` and `credit_debit_notes`; include notes in GST reports; add GSTR-1/3B export; outlet timezone date handling.
7. **Offline POS client (H-07)**
   - IndexedDB outbox for orders/payments, sync replay via existing sync API, connection state + pending count, conflict UI, device registration/revocation.

## Next — Medium

8. **Outlet scoping (M-01):** restaurant-scoped memberships need outlet-level enforcement or a `membership_outlets` table.
9. **CRM correctness and privacy (M-02, M-03):** atomic coupon redemption with per-customer limits; customer export/erasure/anonymization and retention.
10. **Inventory correctness (M-07):** FIFO/expiry batch consumption on sale, reversal on refund/void, expiry alerts, outlet transfers, vendor update and purchase invoice lifecycle.
11. **Ordering/kitchen rules:** enforce modifier group min/max; table merge/transfer and per-line edit/cancel; validate delivery proof against uploaded files (M-05, M-06).
12. **Backups and recovery (M-04):** encrypted scheduled backups, offsite copy, documented and tested restore drill.
13. **Data integrity and performance (M-09):** add missing FK constraints and composite `(restaurant_id, date)` indexes; migration checksum/rollback tests; query-plan checks for reports.
14. **Observability (M-08):** request IDs, structured logs, metrics/tracing, error tracking, readiness checks, alerting.
15. **Audit and loss control (M-10):** file-access audit, tamper-evident audit chain, first-class approval workflow, PIN throttle/lockout, loss-control reconciliation views.
16. **Reservations/AI/platform polish:** public reservation conflict checks/waitlist/reminders; AI provider integration with PII redaction/moderation/usage cost ledger; subscription dunning/grace automation; feature-flag evaluation endpoint.

## Later — Low

17. SEO: `/robots.txt`, root sitemap, JSON-LD, blog/legal pages.
18. Automated cleanup jobs and sync device management.
19. Load/security test suite, coverage thresholds, real-provider contract tests, full per-endpoint tenant-isolation test matrix.
20. Global/immutable platform audit store separate from tenant audit; encrypted secret/config management.

## Acceptance gate for "audit closed"

- All High findings have a fix, a regression test (unit/integration/E2E where applicable) and verification evidence.
- Every module in `01-MODULE-AUDIT.md` is Implemented or has an accepted ticket per remaining gap; no module remains Missing.
- `vitest`, `tsc --noEmit`, `next build` and Playwright E2E pass on the final code.
- A restore drill from an encrypted backup and a cross-tenant authorization test matrix are executed and documented.
