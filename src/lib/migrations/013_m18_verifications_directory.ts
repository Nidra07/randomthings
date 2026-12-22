export const m013M18VerificationsDirectory = {
  id: "013_m18_verifications_directory",
  module: "M18",
  up: `
CREATE TABLE IF NOT EXISTS verifications (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT,
  kind TEXT NOT NULL CHECK(kind IN ('fssai','gstin','pan','address','identity')),
  document_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verified','rejected')),
  notes TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS directory_listings (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  cuisine TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  opt_in INTEGER NOT NULL DEFAULT 0,
  verified INTEGER NOT NULL DEFAULT 0,
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(restaurant_id, outlet_id)
);
CREATE INDEX IF NOT EXISTS idx_verifications_restaurant ON verifications(restaurant_id, status);
CREATE INDEX IF NOT EXISTS idx_directory_listings_public ON directory_listings(opt_in, city, verified);
CREATE INDEX IF NOT EXISTS idx_directory_listings_restaurant ON directory_listings(restaurant_id, outlet_id);
`,
  down: `
DROP INDEX IF EXISTS idx_directory_listings_restaurant;
DROP INDEX IF EXISTS idx_directory_listings_public;
DROP INDEX IF EXISTS idx_verifications_restaurant;
DROP TABLE IF EXISTS directory_listings;
DROP TABLE IF EXISTS verifications;
`,
};
