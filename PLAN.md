# Restro OS — three-surface build plan

## Goal and users
Restro OS is a restaurant operating system with one backend and three distinct surfaces:
1. A public marketing website for restaurant owners evaluating the product.
2. A SaaS control plane for the platform team to run tenants, plans and platform health.
3. A staff workspace for owners, managers, cashiers and kitchen teams during service.

Working means a visitor can understand and start a trial, a platform admin can see live tenant health, and a restaurant team can sign in, open a table and fire a real order to the kitchen from the database-backed app.

## Design brief
- **Who:** independent Indian restaurant owners and their floor teams, plus the Restro OS platform team.
- **Job:** marketing explains the shift in one scroll; the staff app gets one table from open to KOT with the next action always obvious; the platform app shows tenant health without decoration getting in the way.
- **Mood:** warm, brisk, exact.
- **Direction:** **Floor Pass** — cream paper `#FFF3E6`, ink `#22190F`, deep green accent `#0F6B4F`, 14px surfaces, sans typography, oversized tap targets, ticket-like cards.
- **Memorable moment:** a live "pass" ticket on the landing page and the staff table map, where every open table reads like a physical service ticket.

## Scope
In scope for Phase 1: starter adaptation, design tokens, real SQLite seed, marketing home, public plan feed, signup/login/logout, staff overview + table map + order firing + order list, platform overview, seed and API checks, browser checks at 390px and 1280px.

Out of scope for Phase 1 (mapped to later phases): kitchen display, billing and payments UI, menu editing, inventory UI, staff management UI, reservations, platform tenant/plan/flag management and settings.

## Architecture
- **Framework:** existing Next.js App Router + TypeScript strict; one repo, three route groups (`/`, `/platform/*`, `/app/*`).
- **Data:** existing SQLite (`better-sqlite3`) and migrations; all UI reads and writes through `/api/v1/*`. Seed data lives in `src/scripts/seed.ts`, never in components.
- **API additions:** `GET /api/v1/public/plans` exposes active plans so marketing pricing comes from the database. All other surfaces use existing routes.
- **Auth boundary:** server sessions in HttpOnly cookies via `/auth/login`, `/auth/signup`, `/auth/logout`, `/auth/me`. Server routes enforce roles and tenant/outlet scoping; client route shells only guard navigation and hide unavailable actions.
- **Rule ownership:** pricing, taxes, stock, order totals, KOT routing and permission checks stay server-side; UI computes display-only totals.
- **Design system:** CSS variables in `src/app/globals.css`, shared primitives in `src/components/ui.tsx`, icon set in `src/components/icons.tsx`. No new UI dependency; motion is CSS transform/opacity with reduced-motion fallback.
- **Imagery:** two stock photographs in `public/stock/`; product visuals are real DOM/CSS, not screenshots.
- **Secrets and hosting:** none required for Phase 1; local SQLite file at `data/restro.db`. Production secrets stay in environment variables or Vault.

## Risks and assumptions
- The local database is empty; `npm run seed` must be run once before demo login.
- Demo accounts are local-only fixtures and use clearly documented dev credentials.
- Existing tests must stay green; any new behavior gets a test.
- Browser automation in this environment has previously failed internally; if it fails, API/browser evidence and screenshots will be reported honestly.

## Phase 1: Three working surfaces on real data
Goal: an end-to-end vertical slice proving starter, database, API, auth and UI work together across all three surfaces.
- [x] Unpack `nexus/plotline` starter for structure and adapt it into the marketing home with Floor Pass tokens and real copy.
- [x] Add Floor Pass tokens, base styles, shared UI primitives and icon set.
- [x] Add idempotent `src/scripts/seed.ts` creating platform admin, demo restaurants, plans, tables, menu, orders, KOTs, bills, stock and CRM rows.
- [x] Add `GET /api/v1/public/plans` and update the browser manifest/theme.
- [x] Build marketing home with live pricing, product pass, modules, proof, FAQ and CTAs.
- [x] Build `/login`, `/signup` and `/platform/login` with validation, errors, loading and demo-fill actions.
- [x] Build `/app` overview, `/app/tables` table map and order firing, `/app/orders` list, all API-backed.
- [x] Build `/platform` overview listing tenants, MRR, GMV and plan mix.
- [x] Add seed/public-plans integration tests and verify with typecheck, tests, production build, API smoke and browser checks.

Acceptance: open `/` and see live plans from the database; sign in as the demo owner at `/login`; open a free table, add dishes and fire an order; see it in `/app/orders` and the kitchen/KOT data; sign in at `/platform/login` and see the demo restaurants and MRR in `/platform`.

## Phase 2: Service floor operations
Goal: run a live service from table to settled bill.
- [x] Kitchen display by station with start/ready transitions and delayed tickets.
- [x] Bill generation, split/discount with manager PIN, payment capture and receipt view.
- [x] Menu catalogue management (categories, items, availability, prices).
- [x] Inventory list, low-stock view and stock adjustments.

Acceptance: an order fired in Phase 1 appears on `/app/kitchen`, advances to ready, produces a bill, takes a payment and reduces stock.

## Phase 3: SaaS control plane
Goal: operate tenants and commercial controls from `/platform`.
- [x] Restaurant detail, status changes, trial/renewal actions and invoice history.
- [x] Plan editor, feature flags, announcements and platform expenses.
- [x] Audit/activity timeline across tenants.

Acceptance: a platform admin can suspend and restore a tenant, change a plan price and see the marketing pricing update.

## Phase 4: Team, guests and settings
Goal: cover owner back-office work.
- [x] Staff invitations, roles, manager PIN setup and deactivation.
- [x] Reservations, customers/loyalty and feedback views.
- [x] Outlet settings, tax profile and printer/station configuration.

Acceptance: an owner can add a manager, configure outlet settings and manage a booking.

## Phase 5: Hardening and release
Goal: production readiness.
- [x] Settings and platform-admin checks, file access, shared rate limiting and review of audit findings.
- [x] Playwright end-to-end coverage, accessibility and performance passes, offline/PWA verification.
- [x] Deployment configuration and runbook.

Acceptance: desktop and phone flows pass end to end against the production build with no console errors or overflow.
