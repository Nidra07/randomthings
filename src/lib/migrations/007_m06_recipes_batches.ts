export const m007M06RecipesBatches = {
  id: "007_m06_recipes_batches",
  module: "M06",
  up: `
CREATE TABLE IF NOT EXISTS recipe_lines (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL DEFAULT '',
  item_id TEXT NOT NULL,
  ingredient_id TEXT NOT NULL,
  qty REAL NOT NULL CHECK(qty > 0),
  unit TEXT NOT NULL DEFAULT 'g',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(restaurant_id, item_id, ingredient_id)
);
CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  ingredient_id TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 0,
  expiry_date TEXT,
  unit_cost_paise INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recipe_lines_restaurant_item ON recipe_lines(restaurant_id, item_id);
CREATE INDEX IF NOT EXISTS idx_recipe_lines_ingredient ON recipe_lines(restaurant_id, ingredient_id);
CREATE INDEX IF NOT EXISTS idx_batches_restaurant_outlet ON batches(restaurant_id, outlet_id, ingredient_id);
CREATE INDEX IF NOT EXISTS idx_batches_expiry ON batches(restaurant_id, expiry_date);
INSERT OR IGNORE INTO recipe_lines (id, restaurant_id, outlet_id, item_id, ingredient_id, qty, unit, created_at, updated_at)
  SELECT r.id, r.restaurant_id, '', r.item_id, r.ingredient_id, r.qty, COALESCE(i.unit, 'g'), datetime('now'), datetime('now')
  FROM recipes r LEFT JOIN ingredients i ON i.id = r.ingredient_id;
`,
  down: `
DROP INDEX IF EXISTS idx_batches_expiry;
DROP INDEX IF EXISTS idx_batches_restaurant_outlet;
DROP INDEX IF EXISTS idx_recipe_lines_ingredient;
DROP INDEX IF EXISTS idx_recipe_lines_restaurant_item;
DROP TABLE IF EXISTS batches;
DROP TABLE IF EXISTS recipe_lines;
`,
};
