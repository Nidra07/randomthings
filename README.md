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
- [docs/audit/](docs/audit/): historical audit findings and remediation roadmap
- [Deployment runbook](docs/11-deployment-runbook.md): operational guidance
- public/: PWA assets and service worker
- .github/workflows/: automated CI

## Known limitations
The existing audit identifies incomplete diner-facing UI, offline transaction syncing, production payment/messaging/AI integrations, background jobs and operational hardening. Do not treat the specification documents or passing tests as proof of commercial readiness. See docs/audit/ for details.

## Project status

The original specification pack was removed from the active tree. Historical audit documents remain for reference; some links in those records may point to removed specifications. Current implementation and tests are the source of truth.

See [GitHub Actions](https://github.com/Nidra07/randomthings/actions) for current test results. Commercial production readiness has not been certified.
