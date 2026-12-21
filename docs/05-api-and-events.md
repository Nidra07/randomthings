# API and events

Base path `/api/v1`. JSON. Staff use session cookies; diners get a short-lived token tied to outlet and table. All writes accept `Idempotency-Key`. Lists use cursor pagination. Errors: `{ "error": { "code", "message", "details" } }`.

| Group | Main endpoints |
|---|---|
| Auth | POST /auth/otp, /auth/verify, /auth/2fa, /auth/logout |
| Public | GET /public/{slug}/menu; POST /public/{slug}/orders, /assist, /reservations |
| Menu | CRUD /categories, /items, /combos; POST /menu/import, /menu/scan |
| Orders | GET, POST /orders; POST /orders/{id}/rounds, /accept, /reject, /cancel |
| Kitchen | GET /kot; PATCH /kot/{id}/status; CRUD /kitchen-links |
| Billing | POST /bills, /bills/{id}/split, /payments, /refunds, /reprint |
| Webhooks | POST /webhooks/{gateway} (signature verified) |
| Stock | CRUD /ingredients, /recipes; POST /stock/movements |
| Sync | POST /sync/batch, GET /sync/changes?since= |
| Reports | GET /reports/{type}?from=&to=&outlet= |

Events: order.created, order.status_changed, kot.created, kot.ready, table.assist_requested, payment.confirmed, stock.low, item.availability_changed.
