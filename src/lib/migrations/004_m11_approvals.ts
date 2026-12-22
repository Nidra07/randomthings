export const m004M11Approvals = {
  id: "004_m11_approvals",
  module: "M11",
  up: `
CREATE INDEX IF NOT EXISTS idx_audit_log_approvals
  ON audit_log(restaurant_id, outlet_id, action, created_at DESC);
`,
  down: `
DROP INDEX IF EXISTS idx_audit_log_approvals;
`,
};
