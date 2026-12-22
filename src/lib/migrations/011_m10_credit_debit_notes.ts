export const m011M10CreditDebitNotes = {
  id: "011_m10_credit_debit_notes",
  module: "M10",
  up: `
CREATE TABLE IF NOT EXISTS credit_debit_notes (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL,
  bill_id TEXT NOT NULL REFERENCES bills(id),
  note_number TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('credit','debit')),
  amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
  tax_paise INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'issued',
  issued_by TEXT,
  issued_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(restaurant_id, outlet_id, note_number)
);
CREATE INDEX IF NOT EXISTS idx_notes_bill ON credit_debit_notes(restaurant_id, bill_id);
CREATE INDEX IF NOT EXISTS idx_notes_outlet_date ON credit_debit_notes(restaurant_id, outlet_id, issued_at);
`,
  down: `
DROP INDEX IF EXISTS idx_notes_outlet_date;
DROP INDEX IF EXISTS idx_notes_bill;
DROP TABLE IF EXISTS credit_debit_notes;
`,
};
