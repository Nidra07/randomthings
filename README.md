# Restro OS

Multi-tenant restaurant operating system with a staff workspace, platform administration and restaurant APIs.

## Stack
Next.js 15 App Router, React 19, TypeScript, Tailwind CSS, better-sqlite3, Zod, Vitest and Playwright. Node.js 24 matches CI.

## Local development
```sh
git clone https://github.com/Nidra07/randomthings.git
cd randomthings
npm ci
cp .env.example .env.local
npm run dev
```
Open http://localhost:3000. For synthetic demo data, set DEMO_PASSWORD (at least 8 characters) in the shell environment and run npm run seed. Never seed demo accounts into a production database.

## Configuration
See .env.example. APP_SECRET is required in production (use 32+ random bytes); DATABASE_PATH selects persistent SQLite storage; COOKIE_SECURE=1 is required for HTTPS deployments. DEMO_PASSWORD is for synthetic demo accounts only. Keep secrets outside version control.

## Surfaces
- / — marketing and pricing
- /login, /signup, /invite/[token] — authentication and onboarding
- /app — staff workspace: tables, orders, kitchen, menu, stock, team, guests, settings
- /platform/login and /platform — platform administration
- /api/v1 — API routes
- /kds/link/[token] — linked kitchen display

## Verification
```sh
npm run typecheck
npm test
npm run build
npm audit --audit-level=high
npx playwright install chromium
# Export a synthetic DEMO_PASSWORD and APP_SECRET first
npm run test:e2e
```
CI results are available in the Actions tab. The lint script currently runs TypeScript checking, not a dedicated linter.

## Deployment
Build with npm run build and start with npm start, or use the included Docker configuration. Use a Node host with persistent writable SQLite storage, HTTPS, protected secrets and tested backups. See docs/11-deployment-runbook.md. Static hosting alone is insufficient.

## Repository layout
- src/app and src/components: frontend
- src/server: API routes and business services
- src/lib: database, auth, migrations and shared utilities
- tests and e2e: automated verification
- docs and modules: product specifications and audit records

## Known limitations
The existing audit identifies incomplete diner-facing UI, offline transaction syncing, production payment/messaging/AI integrations, background jobs and operational hardening. Do not treat the specification documents or passing tests as proof of commercial readiness. See docs/audit/ for details.

## Original specification index
### Read in this order
1. docs/01-PRD.md
2. docs/02-roles-permissions.md
3. docs/03-architecture.md
4. docs/04-data-model.md
5. docs/05-api-and-events.md
6. docs/06-ux-screens.md
7. docs/07-security-compliance-nfr.md
8. docs/08-roadmap.md
9. docs/09-testing.md
10. docs/10-plans-and-billing.md
11. modules/ (one file per module)

`CLAUDE.md` holds build rules for an AI coding agent.

## Modules
| ID | File | Phase |
|----|------|-------|
| M01 | onboarding-auth-staff | 1 |
| M02 | storefront-qr | 1 |
| M03 | ordering-tables | 1 |
| M04 | delivery-riders | 3 |
| M05 | menu-catalog | 1 |
| M06 | inventory-purchasing | 2 |
| M07 | kitchen-kds-printing | 1 |
| M08 | pos-offline-billing | 1 |
| M09 | payments | 1-2 |
| M10 | gst-invoicing | 1-3 |
| M11 | loss-control-cash | 1-2 |
| M12 | reservations | 2 |
| M13 | crm-loyalty-marketing | 2 |
| M14 | reports | 1-3 |
| M15 | platform-admin-subscriptions | 1-2 |
| M16 | multi-outlet | 3 |
| M17 | ai-features | 2-3 |
| M18 | pwa-seo-integrations | 1-3 |

Phase is the earliest release for the core of a module; docs/08-roadmap.md has the split.

