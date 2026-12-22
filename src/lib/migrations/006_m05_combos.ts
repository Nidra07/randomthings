export const m006M05Combos = {
  id: "006_m05_combos",
  module: "M05",
  up: `
CREATE TABLE IF NOT EXISTS combos (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_paise INTEGER NOT NULL CHECK(price_paise >= 0),
  active INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS combo_lines (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  combo_id TEXT NOT NULL REFERENCES combos(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  variant_id TEXT,
  qty INTEGER NOT NULL DEFAULT 1 CHECK(qty > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_combos_restaurant_outlet ON combos(restaurant_id, outlet_id, active);
CREATE INDEX IF NOT EXISTS idx_combo_lines_combo ON combo_lines(restaurant_id, combo_id);
CREATE INDEX IF NOT EXISTS idx_combo_lines_item ON combo_lines(restaurant_id, item_id);
`,
  down: `
DROP INDEX IF EXISTS idx_combo_lines_item;
DROP INDEX IF EXISTS idx_combo_lines_combo;
DROP INDEX IF EXISTS idx_combos_restaurant_outlet;
DROP TABLE IF EXISTS combo_lines;
DROP TABLE IF EXISTS combos;
`,
};
