export const m010M01InvitationsRecovery = {
  id: "010_m01_invitations_recovery",
  module: "M01",
  up: `
CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT,
  phone TEXT,
  email TEXT,
  role TEXT NOT NULL CHECK(role IN ('owner','manager','cashier','waiter','kitchen')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  revoked_at TEXT,
  invited_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS recovery_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  restaurant_id TEXT,
  code_hash TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invitations_restaurant ON invitations(restaurant_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_invitations_token ON invitations(token_hash);
CREATE INDEX IF NOT EXISTS idx_recovery_codes_user ON recovery_codes(user_id, used_at);
ALTER TABLE users ADD COLUMN two_factor_secret TEXT;
ALTER TABLE users ADD COLUMN two_factor_enabled INTEGER NOT NULL DEFAULT 0;
`,
  down: `
DROP INDEX IF EXISTS idx_recovery_codes_user;
DROP INDEX IF EXISTS idx_invitations_token;
DROP INDEX IF EXISTS idx_invitations_restaurant;
DROP TABLE IF EXISTS recovery_codes;
DROP TABLE IF EXISTS invitations;
`,
};
