export const m016AuditHardening = {
  id: "016_audit_hardening",
  module: "M09",
  up: `
CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  gateway TEXT NOT NULL,
  event_id TEXT NOT NULL,
  received_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_webhook_events_unique ON webhook_events(restaurant_id, gateway, event_id);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon_customer ON coupon_redemptions(coupon_id, customer_id);
`,
  down: `
DROP TABLE IF EXISTS webhook_events;
DROP INDEX IF EXISTS idx_coupon_redemptions_coupon_customer;
`,
};
