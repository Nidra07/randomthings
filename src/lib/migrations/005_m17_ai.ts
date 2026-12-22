export const m005M17Ai = {
  id: "005_m17_ai",
  module: "M17",
  up: `
CREATE TABLE IF NOT EXISTS ai_usage (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  feature TEXT NOT NULL,
  units INTEGER NOT NULL CHECK(units >= 0),
  period TEXT NOT NULL,
  ref_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_quota ON ai_usage(restaurant_id, period, feature);
CREATE INDEX IF NOT EXISTS idx_ai_usage_outlet ON ai_usage(restaurant_id, outlet_id, created_at DESC);
CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  owner_type TEXT NOT NULL,
  owner_id TEXT,
  type TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK(size_bytes >= 0),
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attachments_owner ON attachments(restaurant_id, owner_type, owner_id);
CREATE INDEX IF NOT EXISTS idx_attachments_storage_key ON attachments(restaurant_id, storage_key);
`,
  down: `
DROP INDEX IF EXISTS idx_attachments_storage_key;
DROP INDEX IF EXISTS idx_attachments_owner;
DROP TABLE IF EXISTS attachments;
DROP INDEX IF EXISTS idx_ai_usage_outlet;
DROP INDEX IF EXISTS idx_ai_usage_quota;
DROP TABLE IF EXISTS ai_usage;
`,
};
