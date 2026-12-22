export const m015P5Hardening = {
  id: "015_p5_hardening",
  module: "P5",
  up: `
CREATE TABLE IF NOT EXISTS files (
  name TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT,
  uploaded_by TEXT,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_restaurant ON files(restaurant_id);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  hits TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_updated ON rate_limits(updated_at);
`,
  down: `
DROP INDEX IF EXISTS idx_rate_limits_updated;
DROP TABLE IF EXISTS rate_limits;
DROP INDEX IF EXISTS idx_files_restaurant;
DROP TABLE IF EXISTS files;
`,
};
