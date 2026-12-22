export const m002M07Kitchen = {
  id: "002_m07_stations_printers",
  module: "M07",
  up: `
ALTER TABLE stations ADD COLUMN created_at TEXT;
ALTER TABLE stations ADD COLUMN updated_at TEXT;
ALTER TABLE categories ADD COLUMN station_id TEXT;
CREATE INDEX IF NOT EXISTS idx_categories_station ON categories(restaurant_id, station_id);
CREATE TABLE IF NOT EXISTS printers (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  station_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('usb', 'bt', 'network')),
  paper_width_mm INTEGER NOT NULL CHECK(paper_width_mm IN (58, 80)),
  address TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_printers_station ON printers(restaurant_id, outlet_id, station_id);
CREATE INDEX IF NOT EXISTS idx_printers_outlet ON printers(restaurant_id, outlet_id, active);
ALTER TABLE print_jobs ADD COLUMN printer_id TEXT;
CREATE INDEX IF NOT EXISTS idx_print_jobs_printer ON print_jobs(restaurant_id, outlet_id, printer_id);
`,
  down: `
DROP INDEX IF EXISTS idx_print_jobs_printer;
ALTER TABLE print_jobs DROP COLUMN printer_id;
DROP INDEX IF EXISTS idx_printers_outlet;
DROP INDEX IF EXISTS idx_printers_station;
DROP TABLE IF EXISTS printers;
DROP INDEX IF EXISTS idx_categories_station;
ALTER TABLE categories DROP COLUMN station_id;
ALTER TABLE stations DROP COLUMN updated_at;
ALTER TABLE stations DROP COLUMN created_at;
`,
};
