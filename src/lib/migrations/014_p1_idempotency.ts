export const m014P1Idempotency = {
  id: "014_p1_idempotency",
  module: "P1",
  up: `
ALTER TABLE idempotency_keys ADD COLUMN request_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_idempotency_keys_scope ON idempotency_keys(restaurant_id, scope_key);
`,
  down: `
DROP INDEX IF EXISTS idx_idempotency_keys_scope;
ALTER TABLE idempotency_keys DROP COLUMN request_hash;
`,
};
