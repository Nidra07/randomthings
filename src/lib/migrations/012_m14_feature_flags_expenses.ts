export const m012M14FeatureFlagsExpenses = {
  id: "012_m14_feature_flags_expenses",
  module: "M14",
  up: `
CREATE TABLE IF NOT EXISTS feature_flags (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 0,
  rollout_percent INTEGER NOT NULL DEFAULT 0 CHECK(rollout_percent >= 0 AND rollout_percent <= 100),
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS platform_expenses (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT,
  outlet_id TEXT,
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
  spent_at TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_platform_expenses_tenant ON platform_expenses(restaurant_id, outlet_id, spent_at);
CREATE INDEX IF NOT EXISTS idx_platform_expenses_date ON platform_expenses(spent_at);
`,
  down: `
DROP INDEX IF EXISTS idx_platform_expenses_date;
DROP INDEX IF EXISTS idx_platform_expenses_tenant;
DROP TABLE IF EXISTS platform_expenses;
DROP TABLE IF EXISTS feature_flags;
`,
};
