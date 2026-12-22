const TRIGGER_TABLES = [
  { name: "categories", type: "category", outletExpr: "''", softDelete: true },
  { name: "menu_items", type: "menu_item", outletExpr: "''", softDelete: true },
  { name: "item_variants", type: "item_variant", outletExpr: "''", softDelete: false },
  { name: "dining_tables", type: "dining_table", outletExpr: "NEW.outlet_id", softDelete: true },
  { name: "table_sessions", type: "table_session", outletExpr: "NEW.outlet_id", softDelete: false },
  { name: "orders", type: "order", outletExpr: "NEW.outlet_id", softDelete: true },
  {
    name: "order_lines",
    type: "order_line",
    outletExpr: "COALESCE((SELECT outlet_id FROM orders WHERE id = NEW.order_id), '')",
    softDelete: false,
  },
  { name: "bills", type: "bill", outletExpr: "NEW.outlet_id", softDelete: false },
  {
    name: "bill_lines",
    type: "bill_line",
    outletExpr: "COALESCE((SELECT outlet_id FROM bills WHERE id = NEW.bill_id), '')",
    softDelete: false,
  },
  { name: "payments", type: "payment", outletExpr: "NEW.outlet_id", softDelete: false },
] as const;

function triggersUp(): string {
  const parts: string[] = [];
  for (const t of TRIGGER_TABLES) {
    const outletForOld = t.outletExpr.replace(/NEW\./g, "OLD.");
    const upsertExpr = t.softDelete
      ? `CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'upsert' END`
      : `'upsert'`;
    parts.push(`
CREATE TRIGGER IF NOT EXISTS trg_sync_${t.name}_ins AFTER INSERT ON ${t.name} BEGIN
  INSERT INTO sync_changes (restaurant_id, outlet_id, entity_type, entity_id, operation, changed_at)
  VALUES (NEW.restaurant_id, ${t.outletExpr}, '${t.type}', NEW.id, ${upsertExpr}, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;`);
    parts.push(`
CREATE TRIGGER IF NOT EXISTS trg_sync_${t.name}_upd AFTER UPDATE ON ${t.name} BEGIN
  INSERT INTO sync_changes (restaurant_id, outlet_id, entity_type, entity_id, operation, changed_at)
  VALUES (NEW.restaurant_id, ${t.outletExpr}, '${t.type}', NEW.id, ${upsertExpr}, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;`);
    parts.push(`
CREATE TRIGGER IF NOT EXISTS trg_sync_${t.name}_del AFTER DELETE ON ${t.name} BEGIN
  INSERT INTO sync_changes (restaurant_id, outlet_id, entity_type, entity_id, operation, changed_at)
  VALUES (OLD.restaurant_id, ${outletForOld}, '${t.type}', OLD.id, 'delete', strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;`);
  }
  return parts.join("\n");
}

function baselineRows(): string {
  const parts: string[] = [];
  for (const t of TRIGGER_TABLES) {
    const outletSelect = t.outletExpr.replace(/NEW\./g, (t as { name: string }).name === "order_lines" ? "" : "");
    let selectOutlet = outletSelect;
    if (t.name === "order_lines") selectOutlet = "COALESCE((SELECT outlet_id FROM orders o WHERE o.id = order_lines.order_id), '')";
    if (t.name === "bill_lines") selectOutlet = "COALESCE((SELECT outlet_id FROM bills b WHERE b.id = bill_lines.bill_id), '')";
    const op = t.softDelete
      ? `CASE WHEN deleted_at IS NOT NULL THEN 'delete' ELSE 'upsert' END`
      : `'upsert'`;
    parts.push(`INSERT INTO sync_changes (restaurant_id, outlet_id, entity_type, entity_id, operation, changed_at)
SELECT restaurant_id, ${selectOutlet}, '${t.type}', id, ${op}, strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM ${t.name};`);
  }
  return parts.join("\n");
}

function triggersDown(): string {
  return TRIGGER_TABLES.map((t) => `DROP TRIGGER IF EXISTS trg_sync_${t.name}_ins;
DROP TRIGGER IF EXISTS trg_sync_${t.name}_upd;
DROP TRIGGER IF EXISTS trg_sync_${t.name}_del;`).join("\n");
}

export const m001M08Sync = {
  id: "001_m08_sync",
  module: "M08",
  up: `
CREATE TABLE IF NOT EXISTS sync_changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  restaurant_id TEXT NOT NULL,
  outlet_id TEXT NOT NULL DEFAULT '',
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK(operation IN ('upsert', 'delete')),
  changed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_changes_scope ON sync_changes(restaurant_id, outlet_id, seq);
CREATE INDEX IF NOT EXISTS idx_sync_changes_entity ON sync_changes(restaurant_id, entity_type, entity_id, seq);
ALTER TABLE sync_batches ADD COLUMN client_batch_id TEXT;
ALTER TABLE sync_batches ADD COLUMN result_json TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_batches_client
  ON sync_batches(restaurant_id, outlet_id, client_batch_id) WHERE client_batch_id IS NOT NULL;
${triggersUp()}
${baselineRows()}
`,
  down: `
${triggersDown()}
DROP INDEX IF EXISTS idx_sync_batches_client;
ALTER TABLE sync_batches DROP COLUMN result_json;
ALTER TABLE sync_batches DROP COLUMN client_batch_id;
DROP INDEX IF EXISTS idx_sync_changes_entity;
DROP INDEX IF EXISTS idx_sync_changes_scope;
DROP TABLE IF EXISTS sync_changes;
`,
};
