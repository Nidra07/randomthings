export const m009M04DeliveryProofs = {
  id: "009_m04_delivery_proofs",
  module: "M04",
  up: `
CREATE TABLE IF NOT EXISTS delivery_proofs (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('photo','signature','otp','note')),
  file_url TEXT,
  note TEXT,
  received_by TEXT,
  captured_by TEXT,
  captured_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_delivery_proofs_delivery ON delivery_proofs(restaurant_id, delivery_id);
CREATE INDEX IF NOT EXISTS idx_delivery_proofs_order ON delivery_proofs(restaurant_id, order_id);
`,
  down: `
DROP INDEX IF EXISTS idx_delivery_proofs_order;
DROP INDEX IF EXISTS idx_delivery_proofs_delivery;
DROP TABLE IF EXISTS delivery_proofs;
`,
};
