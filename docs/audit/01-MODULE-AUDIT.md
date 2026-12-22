# Module-by-Module Audit (M01–M18)

Legend: **Implemented** = core endpoint/logic exists; **Partial** = core exists with material gaps; **Missing** = not present or only placeholder.

**Overall:** all 18 modules are present. None is fully production-complete; each has backend coverage and most have staff/platform UI, but the gaps below remain.

## M01 — Onboarding, auth and staff

**Status: Partial**

Implemented:
- Signup, login/logout, `/auth/me`, switch restaurant/outlet, change password, PIN set/verify, OTP request/verify, 2FA setup/enable/disable with TOTP + recovery codes, session list/revoke (`src/server/routes/auth.ts`).
- Staff list/invite/update/reset password, permission overrides, invitation accept, settings, outlets, domains, uploads, backups (`src/server/routes/admin.ts`, migration `010`).
- UI: `/login`, `/signup`, `/platform/login`, `/invite/[token]`, `/app/team`, `/app/settings`.
- Hardened: DB-backed rate limits on login and OTP, 2FA on OTP verify, `crypto.randomInt` OTPs, `devCode` only when `NODE_ENV !== production`, auth failures audit-logged.

Gaps:
- `devCode` is still returned by `/auth/otp/request` whenever not running in production (local mode); ensure staging/preview builds always set `NODE_ENV=production` or gate on an explicit local flag.
- TOTP secrets are stored plaintext in `users.two_factor_secret`; no encryption at rest or key rotation.
- No self-service "forgot password" / recovery-email flow; staff password reset returns/changes the password directly.
- Memberships are restaurant-level only; an invited `outlet_id` is not enforced after acceptance (`memberships` has no outlet scope).
- No account lockout beyond rate limits; no mandatory 2FA policy for owners/platform admins.
- Staff UI covers list/invite/PIN; permission override editing and session management are API-only.

## M02 — Storefront and QR

**Status: Partial**

Implemented:
- Public restaurant/menu lookup, QR table session token, cart add/update/clear, public order placement from cart or lines, public order view, assistance, feedback, leads, public assistant, public reservation slots/create (`src/server/routes/public.ts`).
- QR generation for tables (`src/server/routes/tables.ts`), diner token issuing/reading (`src/lib/auth.ts`), storefront settings.
- UI: KDS link page; no diner page.

Gaps:
- **No diner-facing UI/storefront**: menu, item sheet, cart, checkout, order status, assistance and booking screens from `docs/06-ux-screens.md` are not built; APIs have no consumer.
- Public write endpoints (cart, orders, feedback, leads, reservations, assistant) lack rate limiting, CAPTCHA or abuse detection.
- Cart abandonment/expiry cleanup job absent (carts persist indefinitely).
- No QR token rotation/revocation for diners; signing fallback remains in non-production.
- Storefront settings limited to tagline/banner; no hours, out-of-stock messaging, search/filter, theme, or allergen display.

## M03 — Ordering and tables

**Status: Partial**

Implemented:
- Areas/tables/table sessions/QR, order create/list/detail/status/rounds, KOT generation/status/reprint, kitchen links/KDS token, order events (`src/server/routes/orders.ts`, `tables.ts`, `services/orders.ts`).
- UI: `/app/tables` (floor map, open table, fire order), `/app/orders` (live orders, billing).
- Hardened: item prices are server-derived; custom lines require `allowCustomLines` plus owner/manager PIN approval and audit; modifiers resolved from DB; `outletId=all` restricted to owners/managers.

Gaps:
- Modifier group min/max selection rules are not enforced during order resolution.
- `interState` is never set true by order routes (`services/orders.ts` sets `interState: false`), so IGST is unreachable through normal orders.
- No table merge/transfer, per-line edit/cancel after firing, split-order workflow (bill split exists), or scheduled-order processor.
- No realtime order/KDS push; clients poll (`/app/kitchen` uses interval polling).

## M04 — Delivery and riders

**Status: Partial**

Implemented:
- Delivery zones CRUD, couriers CRUD, delivery create/list/status, delivery proof capture (`orders.ts`, migration `009`); alias routes for couriers/deliveries/zones.

Gaps:
- No rider auth/app, shift, GPS tracking, route optimization, delivery OTP verification or proof image preview.
- Proof `fileUrl` is accepted as an arbitrary string without validating that it references an uploaded, same-tenant signed file.
- No COD/cash reconciliation tied to riders; delivery fee/distance is not verified (distance is client-provided).
- No dedicated delivery UI beyond alias forwarding; dispatching is API-only.

## M05 — Menu and catalogue

**Status: Partial**

Implemented:
- Categories, menu items, variants, modifier groups/modifiers, outlet price overrides, CSV import/export, combos CRUD, menu scan route (`src/server/routes/menu.ts`, migration `006`).
- UI: `/app/menu` catalogue management (categories, items, availability, prices); `/app/stock` adjacent.
- Audit coverage for item/price/combo/import changes.

Gaps:
- No time-based/schedule menus, stock-aware availability, allergen/nutrition fields, or item image workflow from the UI.
- Variant, modifier and category structural edits have lighter audit coverage than item/price changes; CSV import lacks preview/transaction confirmation.
- Menu scan is a deterministic local placeholder, not OCR/provider-backed.
- Combos exist in API; no combo builder UI.

## M06 — Inventory and purchasing

**Status: Partial**

Implemented:
- Ingredients CRUD, stock adjustments, purchases, wastage, stock movements, recipes with unit conversion, batches list/create, purchase scan route (`inventory.ts`, `services/inventory.ts`, migrations `006`–`007`).
- UI: `/app/stock` inventory, low-stock view, adjustments, purchases.
- Fixed: low-stock alerts fire when crossing below threshold; negative balances are visible/flagged; wastage/adjustment/purchase/batch writes audited.

Gaps:
- Batches are recorded but not consumed FIFO/expiry on sale; batch quantities can drift from ingredient stock.
- No stock transfer between outlets, vendor update/delete, purchase invoice lifecycle/matching, or supplier price history.
- Unit conversion limited to g/kg/ml/l/pcs; no custom units.
- No expiry alerting for batches.

## M07 — Kitchen, KDS and printing

**Status: Partial**

Implemented:
- Stations and printers CRUD, KOT create/status/reprint, print job queue/status/retry, KDS link/token endpoint (`orders.ts`, `services/kitchen.ts`, migration `002`).
- UI: `/app/kitchen` board with New → Cooking → Ready transitions and delayed tickets; `/app/settings` station/printer configuration; `/kds/link/[token]`.
- Settings/station API tests present (`tests/p4-team-guests-settings.test.ts`).

Gaps:
- No printer driver/bridge or background worker; print jobs remain `pending` until manually updated through the API.
- No realtime KDS updates (polling interval); no ticket bump timer/SLA analytics beyond report fields.
- No offline queue/resilience for printers; no station routing fallback audit.

## M08 — POS and offline billing

**Status: Partial**

Implemented:
- Order creation from POS, table billing, split/merge session billing, offline sync pull/changes/batch (`admin.ts`, `services/sync.ts`, migration `001`).
- UI: POS-style table/order flow in `/app/tables` and `/app/orders` (bill, split, discount, payment, receipt); PWA offline fallback page.

Gaps:
- **No client-side offline POS**: service worker never caches API responses and has no IndexedDB mutation queue, pending-count indicator, reconnect replay or conflict UI.
- Sync entity whitelist covers categories/menu/variants/tables/sessions/orders/lines/bills/payments but conflict policy is coarse; no device registration/revocation.
- `allowCustomLines` is now manager-gated but still bypasses normal menu resolution by design; ensure every custom line is audited (it is currently flagged via `order.custom_lines`).
- No cashier shift handoff UI; cash sessions API-only.

## M09 — Payments

**Status: Partial / mock gateway**

Implemented:
- Bill payments (cash/upi/card/online/wallet + internal deposit method), pending UPI intent, confirm endpoint, webhook endpoint with HMAC verification against a per-tenant configured secret (no default secret), refunds, split bill, deposit exclude from external enum (`billing.ts`, `services/billing.ts`, migration `008`).
- UI: payment capture and receipt view in `/app/orders`.

Gaps:
- Gateway is mock-only; no real PSP adapter/verification.
- Webhook has HMAC but no timestamp/nonce replay window and no stored event IDs; idempotency relies on payment status checks.
- No gateway reconciliation/settlement reports or payout tracking.
- Cash session closing calculations are basic; no denomination count/variance workflow.
- No payment-failure retry/observability.

## M10 — GST and invoicing

**Status: Partial**

Implemented:
- Sequential invoice numbering per financial year, bill lines with HSN/tax, inclusive/exclusive tax, CGST/SGST/IGST split, round-off, refund/void credit notes, GST report, credit/debit notes API (`services/billing.ts`, `routes/billing.ts`, `routes/notes.ts`, migration `011`).
- Tax rates read from configuration; money in integer paise.

Gaps:
- Order path always uses `interState: false`; IGST is only reachable if a caller passes the optional billing flag. Buyer GSTIN/place-of-supply fields are not validated or used to determine tax.
- Two parallel note systems remain: legacy `credit_notes` (refund path, included in reports) and `credit_debit_notes` (new API, stores `tax_paise = 0`, not reflected in GST reports/bill totals).
- No GSTR-1/3B filing pack export; GST report is summary-level only.
- Financial year/date boundaries use UTC ISO strings, not outlet timezone.

## M11 — Loss control and cash

**Status: Partial**

Implemented:
- Manager PIN approvals listing, discount threshold/manager PIN, refund/void manager PIN, cash sessions open/current/close, expenses, day-close report, audit log viewer (`admin.ts`, `reports.ts`).
- UI: approvals surfaced in orders/billing; cash sessions and expenses via API/aliases.

Gaps:
- No dedicated loss-control workflow (variance reason approval, till counts, wastage reason codes).
- Approval list is derived from audit events rather than a first-class approval workflow with states/actions.
- PIN verification has no lockout/actor throttling beyond general rate limits: repeated attempts can lock another manager's PIN.
- No immutable/tamper-evident audit chain; some read/access events (file access) are not audited.

## M12 — Reservations

**Status: Partial**

Implemented:
- Reservation slots CRUD, reservation create/list/update, capacity checks, booking deposits pay/refund/forfeit/apply, public slot/reservation endpoints (`routes/reservations.ts`, migration `008`).
- UI: `/app/guests` reservations view and status changes.
- Deposit apply posts a `deposit` payment on the bill, reduces balance due, and is idempotent.
- Reservation writes audit-logged.

Gaps:
- Public reservation creation has no rate limiting/spam protection; no CAPTCHA/phone verification.
- Table assignment is not validated against table availability/time overlap beyond capacity checks; no waitlist.
- Oversized deposit is rejected rather than split/refunded automatically.
- No reminder notifications or no-show tracking; timestamps use UTC.

## M13 — CRM, loyalty and marketing

**Status: Partial**

Implemented:
- Customers CRUD, loyalty points earn/redeem ledger, coupons with limits/expiry, campaigns create/send (local), feedback/leads (`routes/crm.ts`, `services/loyalty.ts`).
- UI: `/app/guests` customers, loyalty, feedback, reservations.

Gaps:
- Campaign send is a local count + notification; no SMS/WhatsApp/email provider, no retry/outbox; opt-out limited to the `marketing` segment filter.
- Coupon max-use check is race-prone (read count then insert redemption) and has no per-customer limit.
- No customer data export/erasure/anonymization (privacy rights) endpoints; consent audit is minimal.
- Loyalty tier upgrade logic exists but no downgrade/expiry policy.

## M14 — Reports

**Status: Partial**

Implemented:
- Dashboard, sales, menu, finance, kitchen, GST, stock reports, CSV export, day-close (`routes/reports.ts`, `services/reports.ts`).
- UI: `/app` overview dashboard with live KPIs; `/platform` MRR/GMV and tenant health.
- `outletId=all` views are now restricted to owners/managers (`tests/p2-security.test.ts`).

Gaps:
- Date ranges handled in UTC ISO; no outlet timezone support.
- No scheduled report delivery, saved filters, or realtime dashboards.
- New `credit_debit_notes` are not included in reports; refunds/tax reports need reconciliation against legacy `credit_notes`.
- No export of per-module audit/loss reports beyond CSV.

## M15 — Platform admin and subscriptions

**Status: Partial**

Implemented:
- Platform restaurants status, plans, subscriptions, invoices, announcements, feature flags, platform expenses, tenant suspension check in auth (`routes/platform.ts`, migration `012`).
- UI: `/platform`, `/platform/restaurants(+detail)`, `/platform/plans`, `/platform/flags` (`/feature-flags`), `/platform/announcements`, `/platform/expenses`, `/platform/activity`, `/platform/overview`, `/platform/login`.
- Platform-admin guard enforced across all platform routes; plan/subscription/flag/expense/status changes audited with reasons.

Gaps:
- Subscription lifecycle is basic: no dunning/grace/read-only automation, no renewal invoice scheduler, no payment collection gateway.
- Feature flags are stored and editable but there is no tenant rollout evaluation endpoint or UI exposure of flags to tenants.
- No automated backup/restore scheduler; backup remains an unencrypted whole-DB copy exposed to platform admins.
- Platform audit trail shares the tenant `audit_log` table; no separate immutable global audit store.

## M16 — Multi-outlet

**Status: Partial**

Implemented:
- Outlets CRUD, switch outlet/restaurant, outlet-scoped orders/tables/settings, report `outletId` selection (`admin.ts`, `auth.ts`), outlet settings/printers/stations UI in `/app/settings`.

Gaps:
- Membership model is restaurant-level, not outlet-scoped; invited `outlet_id` is re-validated on acceptance but not enforced afterwards, and any restaurant member can switch to any outlet of that restaurant.
- No outlet-level inventory transfers or consolidated multi-outlet menu pricing UI (override API exists).
- Kitchen/print/report scoping varies; some shared tables are restaurant-scoped only.

## M17 — AI features

**Status: Partial / local deterministic provider**

Implemented:
- AI assist, voice bill parser, dish photo generation placeholder, upsell suggestions, menu/purchase scans, quota config and usage ledger, attachments (`routes/ai.ts`, `services/ai.ts`, `ai-provider.ts`, `ai-config.ts`, migrations `005`, migration for usage).
- Upsell pairing is deterministic by dish name ordering (stable tests).

Gaps:
- Provider is deterministic local/mock; no real LLM/vision/OCR integration or provider credential management.
- Scans return `needs_configuration` until a provider is swapped; `ai_jobs` exists but has no worker/retry queue.
- No PII redaction, safety moderation, prompt-injection controls or cost ledger in paise for external providers.
- No AI usage/admin UI beyond environment-configurable quotas; AI inputs/outputs have no audit trail for customer data.

## M18 — PWA, SEO and integrations

**Status: Partial**

Implemented:
- Verification submissions and platform review, directory listings opt-in/publish, public directory list/detail API, dynamic sitemap API (`routes/directory.ts`, migration `013`).
- PWA: manifest, 192/512 icons, service worker (no API caching, offline page, cache-first static assets), `/offline`, install registration.
- Marketing home with live pricing, metadata/Open Graph in `src/app/layout.tsx`; Playwright offline/PWA/a11y tests.

Gaps:
- No diner storefront UI (see M02) and no directory UI page (the `/directory` alias forwards to the marketing home rather than rendering listings).
- No `/robots.txt`; sitemap is served from the API route rather than the conventional site root.
- No structured data/JSON-LD for restaurants/plans, no blog/about/legal pages from `docs/06-ux-screens.md`.
- No i18n/translation catalogs (English/Hindi) despite the `docs/06` principle; UI strings are hardcoded English.
- No outbound integration/webhook configuration or third-party connectors; no directory abuse/report controls.
