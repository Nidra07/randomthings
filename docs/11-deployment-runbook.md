# Restro OS — Deployment Runbook

## 1. Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `APP_SECRET` | Production: yes (32+ random chars) | Signs sessions, webhook payloads and uploaded-file URLs. Never commit it; set it on the host or in your secret manager. |
| `COOKIE_SECURE` | Production behind HTTPS: `1` | Adds the `Secure` attribute to the session cookie. |
| `DATABASE_PATH` | No (default `./data/restro.db`) | SQLite database file. In containers use `/app/data/restro.db`. |
| `DEMO_PASSWORD` | Only for seeding | Password for demo accounts used by `npm run seed`. Not needed on a production server. |
| `PORT` / `HOSTNAME` | No | Server binding (`3000` / `0.0.0.0` in containers). |

Data lives under `data/`: `restro.db` (with `-wal`/`-shm` sidecars), `uploads/` and `backups/`. Mount `data/` on persistent storage and back it up together.

## 2. Local development

```bash
npm install
npm run seed        # needs DEMO_PASSWORD (min 8 chars)
npm run dev         # http://127.0.0.1:3000
```

Migrations in `src/lib/migrations/` run automatically when the database is opened, so a fresh `DATABASE_PATH` needs no manual SQL.

## 3. Production with Docker

```bash
cp .env.example .env        # fill APP_SECRET (openssl rand -hex 32), COOKIE_SECURE=1
docker compose up -d --build
docker compose ps           # web should become healthy
```

The image is a multi-stage build on `node:24-bookworm-slim`, runs as non-root `nextjs` (uid 1001), uses Next standalone output and exposes a healthcheck on `GET /api/v1/health`. The `restro-data` volume holds `/app/data`.

Put a TLS-terminating reverse proxy (Caddy, Nginx, or your cloud load balancer) in front of port 3000, forward `X-Forwarded-Proto`/`X-Real-IP`, and keep port 3000 off the public interface. Rate limits are stored in SQLite (`rate_limits`) so they are shared across workers and survive restarts; the reverse proxy should still cap request bodies and slow-loris connections.

Without Docker:

```bash
npm ci
npm run build
NODE_ENV=production APP_SECRET=... COOKIE_SECURE=1 DATABASE_PATH=/var/lib/restro/restro.db npm run start
```

Ensure the service user can write the `data/` directory (SQLite WAL, uploads, backups).

## 4. Release procedure

1. Run checks locally or let CI (`.github/workflows/ci.yml`) pass: `npm run lint`, `npm test`, `npm run build`, and `npm run test:e2e`.
2. Take a database backup (section 6) and tag the previous image for rollback.
3. Build and start the new image; watch `docker compose logs -f web`.
4. Smoke test:
   - `curl -fsS http://127.0.0.1:3000/api/v1/health` returns `{"data":{"status":"ok",...}}`.
   - `/`, `/login`, `/platform/login` return 200.
   - `/sw.js` has `Cache-Control: no-cache` and `/manifest.webmanifest` lists the 192 and 512 icons.
   - Sign in as staff and open `/app`; open a bill and take a test payment only if this is a staging database.
5. Confirm the security headers (`X-Content-Type-Options`, `X-Frame-Options`, CSP, HSTS in production) on a response.

## 5. End-to-end checks

Playwright drives the production build, seeded demo data, accessibility (axe WCAG 2 A/AA), performance budgets and offline/PWA behaviour:

```bash
npx playwright install chromium
DEMO_PASSWORD='choose-a-test-password' npx playwright test
```

The config builds into `.next-e2e/`, seeds `.next-e2e/e2e.db` and starts the server on port 3100, so it does not touch the development database. Set `E2E_BASE_URL` to test an already-running server instead. The service worker registers only in production builds (`NODE_ENV=production`); after deploying a new service-worker version, update the `VERSION` constant in `public/sw.js` so old caches are cleared.

## 6. Backup and restore

- Platform admins can create a backup from the platform console (`POST /api/v1/backups`), stored in `data/backups/` and recorded in the audit log.
- For a consistent SQLite copy with WAL enabled, either stop the service briefly and copy `data/restro.db*`, or run `sqlite3 data/restro.db ".backup '/backups/restro-$(date +%F).db'"`.
- Copy `data/uploads/` alongside the database snapshot; file metadata lives in the `files` table and signed URLs depend on `APP_SECRET`.
- Restore: stop the service, replace `data/restro.db` (remove stale `-wal`/`-shm`), restore `data/uploads/`, start the service, verify `/api/v1/health` and a staff login. Rotate `APP_SECRET` if the backup was exposed.

## 7. Secret rotation

- `APP_SECRET`: generate a new value, redeploy, then expect all sessions to be signed out and previously issued file URLs to stop working (clients receive fresh URLs from the upload endpoint).
- Webhook secret (`payments.gateway_webhook_secret`): update in Settings (owner only) and in the payment gateway together.
- `DEMO_PASSWORD`: only affects seeded demo accounts; change it and re-seed on non-production environments. Never set it on production.
- Never commit `.env*` files or copy secrets into tickets/logs; `.env.example` lists names only.

## 8. Rollback

1. Stop the new container and start the previous image tag (`docker compose down` then pin the old tag in `docker-compose.yml` or `docker run`).
2. Database migrations are additive (new tables/indexes). If a release requires restoring, use the pre-release backup from section 6.
3. Re-run the smoke checks in section 4 and note the incident in the release log.
