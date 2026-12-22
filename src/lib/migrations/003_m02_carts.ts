export const m003M02Carts = {
  id: "003_m02_carts",
  module: "M02",
  up: `
CREATE TABLE IF NOT EXISTS carts (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  table_id TEXT,
  session_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'converted', 'expired', 'abandoned')),
  items_json TEXT NOT NULL DEFAULT '[]',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_carts_session ON carts(restaurant_id, outlet_id, session_id, status);
CREATE INDEX IF NOT EXISTS idx_carts_table ON carts(restaurant_id, outlet_id, table_id);
CREATE INDEX IF NOT EXISTS idx_carts_expiry ON carts(expires_at);
`,
  down: `
DROP INDEX IF EXISTS idx_carts_expiry;
DROP INDEX IF EXISTS idx_carts_table;
DROP INDEX IF EXISTS idx_carts_session;
DROP TABLE IF EXISTS carts;
`,
};
