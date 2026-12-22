import { newId, nowIso, tx, type DB } from "@/lib/db";
import { ApiError } from "@/lib/errors";

export const AI_FEATURES = [
  "assist",
  "voice-bill",
  "photos",
  "suggestions",
  "menu_scan",
  "purchase_scan",
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

const DEFAULT_PLAN_QUOTAS: Record<string, number> = {
  express: 50,
  starter: 100,
  growth: 1000,
  pro: 10000,
};

export function currentAiPeriod(date = new Date()): string {
  return date.toISOString().slice(0, 7);
}

export function quotaForPlan(planCode: string): number {
  const normalized = (planCode || "starter").toLowerCase();
  const direct = process.env[`AI_QUOTA_${normalized.toUpperCase()}`];
  if (direct != null && direct !== "" && Number.isFinite(Number(direct))) return Math.max(0, Math.floor(Number(direct)));
  const rawMap = process.env.AI_PLAN_MONTHLY_QUOTAS;
  if (rawMap) {
    try {
      const parsed = JSON.parse(rawMap) as Record<string, unknown>;
      if (parsed && Number.isFinite(Number(parsed[normalized]))) return Math.max(0, Math.floor(Number(parsed[normalized])));
    } catch {
      // Ignore malformed config and use the configured defaults below.
    }
  }
  return DEFAULT_PLAN_QUOTAS[normalized] ?? DEFAULT_PLAN_QUOTAS.starter;
}

export function activePlanCode(db: DB, restaurantId: string): string {
  const row = db
    .prepare(
      `SELECT plan_code FROM subscriptions WHERE restaurant_id = ? AND status NOT IN ('canceled', 'expired')
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(restaurantId) as { plan_code: string } | undefined;
  return row?.plan_code ?? "starter";
}

export function aiQuotaStatus(db: DB, restaurantId: string, feature?: AiFeature) {
  const planCode = activePlanCode(db, restaurantId);
  const period = currentAiPeriod();
  const limit = quotaForPlan(planCode);
  const used = feature
    ? (db
        .prepare(`SELECT COALESCE(SUM(units), 0) AS total FROM ai_usage WHERE restaurant_id = ? AND period = ? AND feature = ?`)
        .get(restaurantId, period, feature) as { total: number }).total
    : (db
        .prepare(`SELECT COALESCE(SUM(units), 0) AS total FROM ai_usage WHERE restaurant_id = ? AND period = ?`)
        .get(restaurantId, period) as { total: number }).total;
  return { planCode, period, limit, used, remaining: Math.max(0, limit - used) };
}

export function assertAiQuota(db: DB, restaurantId: string, units = 1) {
  const status = aiQuotaStatus(db, restaurantId);
  if (status.used + units > status.limit) {
    throw new ApiError(429, "ai_quota_exceeded", "Monthly AI quota reached for this plan", status);
  }
  return status;
}

export function consumeAiQuota(
  db: DB,
  tenant: { restaurantId: string; outletId: string },
  feature: AiFeature,
  input: { units?: number; refId?: string | null; metadata?: Record<string, unknown> } = {}
) {
  const units = Math.max(1, Math.floor(input.units ?? 1));
  return tx(db, () => {
    const status = assertAiQuota(db, tenant.restaurantId, units);
    const id = newId();
    const period = currentAiPeriod();
    db.prepare(
      `INSERT INTO ai_usage (id, restaurant_id, outlet_id, feature, units, period, ref_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      tenant.restaurantId,
      tenant.outletId,
      feature,
      units,
      period,
      input.refId ?? null,
      JSON.stringify(input.metadata ?? {}),
      nowIso()
    );
    return { id, feature, units, period, planCode: status.planCode, limit: status.limit, used: status.used + units, remaining: Math.max(0, status.limit - status.used - units) };
  });
}
