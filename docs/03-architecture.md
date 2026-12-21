# Architecture

## Recommended stack
| Layer | Choice |
|---|---|
| Web | Next.js, TypeScript, Tailwind, installable PWA |
| API | Next.js route handlers or NestJS; REST |
| Database | PostgreSQL with row-level security |
| Realtime | WebSocket (Socket.IO or Supabase Realtime) |
| Jobs and cache | Redis with BullMQ |
| Files | S3-compatible storage |
| Offline | Service worker and IndexedDB (Dexie) |
| Printing | Browser print; local print agent for ESC/POS |
| AI | LLM with vision, image model, speech-to-text, behind one internal interface |
| Ops | Docker, CI, error tracking, daily backups |

Start as a modular monolith: one deployable, one folder per module.

## Tenancy
Every tenant table has `restaurant_id` and `outlet_id` where relevant. Enforce with row-level security and server checks. Never trust an ID from the client.

## Offline design
- Device creates UUIDs and an idempotency key for each order, bill and payment.
- Writes go to IndexedDB, then to an outbox that syncs in order.
- Server ignores a repeated key and returns the first result.
- Invoice numbers: each billing device gets its own series prefix, so numbers never collide offline.
- Conflicts: orders and payments are append-only; menu and price edits are server-wins.

## Limits to design around
- Without internet, separate devices cannot sync through the cloud. Offline covers billing and printing on the device itself. Offline KDS on a second screen needs a local hub (later phase) or a printed KOT.
- A locally generated UPI QR can be shown offline, but payment cannot be verified. Mark it "unverified" until confirmed.
- Browser support for Bluetooth and USB printing varies, and iOS Safari supports neither. Test target printers early.

## Realtime
Channels per outlet: `orders`, `kitchen:{station}`, `tables`, `alerts`. On reconnect the client refetches state, then resumes events.
