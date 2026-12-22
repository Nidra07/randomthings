import type { DB } from "@/lib/db";
import { m001M08Sync } from "./001_m08_sync";
import { m002M07Kitchen } from "./002_m07_stations_printers";
import { m003M02Carts } from "./003_m02_carts";
import { m004M11Approvals } from "./004_m11_approvals";
import { m005M17Ai } from "./005_m17_ai";
import { m006M05Combos } from "./006_m05_combos";
import { m007M06RecipesBatches } from "./007_m06_recipes_batches";
import { m008M12BookingDeposits } from "./008_m12_booking_deposits";
import { m009M04DeliveryProofs } from "./009_m04_delivery_proofs";
import { m010M01InvitationsRecovery } from "./010_m01_invitations_recovery";
import { m011M10CreditDebitNotes } from "./011_m10_credit_debit_notes";
import { m012M14FeatureFlagsExpenses } from "./012_m14_feature_flags_expenses";
import { m013M18VerificationsDirectory } from "./013_m18_verifications_directory";
import { m014P1Idempotency } from "./014_p1_idempotency";
import { m015P5Hardening } from "./015_p5_hardening";
import { m016AuditHardening } from "./016_audit_hardening";

export type Migration = { id: string; module: string; up: string; down: string };

export const MIGRATIONS: Migration[] = [
  m001M08Sync,
  m002M07Kitchen,
  m003M02Carts,
  m004M11Approvals,
  m005M17Ai,
  m006M05Combos,
  m007M06RecipesBatches,
  m008M12BookingDeposits,
  m009M04DeliveryProofs,
  m010M01InvitationsRecovery,
  m011M10CreditDebitNotes,
  m012M14FeatureFlagsExpenses,
  m013M18VerificationsDirectory,
  m014P1Idempotency,
  m015P5Hardening,
  m016AuditHardening,
];

export function runMigrations(db: DB): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, module TEXT NOT NULL, applied_at TEXT NOT NULL)`);
  const applied = new Set(
    (db.prepare(`SELECT id FROM schema_migrations`).all() as { id: string }[]).map((r) => r.id)
  );
  for (const m of MIGRATIONS) {
    if (applied.has(m.id)) continue;
    db.exec("BEGIN");
    try {
      db.exec(m.up);
      db.prepare(`INSERT INTO schema_migrations (id, module, applied_at) VALUES (?, ?, ?)`).run(m.id, m.module, new Date().toISOString());
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}
