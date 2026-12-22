export const m008M12BookingDeposits = {
  id: "008_m12_booking_deposits",
  module: "M12",
  up: `
CREATE TABLE IF NOT EXISTS booking_deposits (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  reservation_id TEXT NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  amount_paise INTEGER NOT NULL CHECK(amount_paise >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','refunded','applied','forfeited')),
  method TEXT,
  paid_at TEXT,
  refunded_at TEXT,
  applied_bill_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_booking_deposits_reservation ON booking_deposits(restaurant_id, reservation_id);
CREATE INDEX IF NOT EXISTS idx_booking_deposits_outlet ON booking_deposits(restaurant_id, outlet_id, status);
`,
  down: `
DROP INDEX IF EXISTS idx_booking_deposits_outlet;
DROP INDEX IF EXISTS idx_booking_deposits_reservation;
DROP TABLE IF EXISTS booking_deposits;
`,
};
