import { type DB, newId, nowIso } from "./db";

export const DEFAULT_SETTINGS: Record<string, string> = {
  "tax.scheme": "regular",
  "tax.default_rate_bps": "500",
  "tax.prices_include_tax": "true",
  "tax.gstin": "",
  "billing.round_off": "true",
  "billing.invoice_prefix": "INV",
  "billing.next_bill_note": "Thank you for dining with us!",
  "orders.max_discount_percent": "50",
  "orders.auto_accept_qr": "true",
  "gps.guard_enabled": "false",
  "gps.radius_m": "150",
  "loyalty.enabled": "true",
  "loyalty.earn_points_per_100_rupees": "1",
  "loyalty.redeem_paise_per_point": "100",
  "loyalty.tier_silver_spend_paise": "500000",
  "loyalty.tier_gold_spend_paise": "1500000",
  "payments.upi_vpa": "",
  "payments.upi_merchant_name": "",
  "payments.gateway": "mock",
  "payments.gateway_webhook_secret": "",
  "delivery.default_fee_paise": "3000",
  "delivery.free_above_paise": "49900",
  "delivery.min_order_paise": "9900",
  "kitchen.auto_print": "false",
  "storefront.tagline": "Freshly made, served with care",
  "storefront.banner_url": "",
};

export function getSettingsMap(db: DB, restaurantId: string, outletId?: string): Record<string, string> {
  const rows = db
    .prepare(
      `SELECT key, value, outlet_id FROM settings WHERE restaurant_id = ? AND outlet_id IN ('', ?) ORDER BY CASE WHEN outlet_id = '' THEN 0 ELSE 1 END`
    )
    .all(restaurantId, outletId || "") as { key: string; value: string; outlet_id: string }[];
  const map: Record<string, string> = { ...DEFAULT_SETTINGS };
  for (const r of rows) map[r.key] = r.value;
  return map;
}

export function getSetting(
  db: DB,
  restaurantId: string,
  outletId: string | undefined,
  key: string,
  fallback?: string
): string {
  const row = db
    .prepare(
      `SELECT value FROM settings WHERE restaurant_id = ? AND key = ? AND outlet_id IN ('', ?) ORDER BY CASE WHEN outlet_id = ? THEN 0 ELSE 1 END LIMIT 1`
    )
    .get(restaurantId, key, outletId || "", outletId || "") as { value: string } | undefined;
  if (row) return row.value;
  if (fallback !== undefined) return fallback;
  return DEFAULT_SETTINGS[key] ?? "";
}

export function getNumberSetting(
  db: DB,
  restaurantId: string,
  outletId: string | undefined,
  key: string,
  fallback = 0
): number {
  const raw = getSetting(db, restaurantId, outletId, key, String(fallback));
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function getBoolSetting(
  db: DB,
  restaurantId: string,
  outletId: string | undefined,
  key: string,
  fallback = false
): boolean {
  const raw = getSetting(db, restaurantId, outletId, key, fallback ? "true" : "false");
  return raw === "true" || raw === "1" || raw === "yes";
}

export function setSetting(
  db: DB,
  restaurantId: string,
  outletId: string | undefined,
  key: string,
  value: string
): void {
  db.prepare(
    `INSERT INTO settings (id, restaurant_id, outlet_id, key, value, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(restaurant_id, outlet_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(newId(), restaurantId, outletId || "", key, value, nowIso());
}

export function seedDefaultSettings(db: DB, restaurantId: string): void {
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    setSetting(db, restaurantId, "", key, value);
  }
}

export function isSecretSettingKey(key: string): boolean {
  return /(secret|password|token|api[_-]?key|private[_-]?key)/i.test(key);
}

export function redactSettings(map: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(map)) {
    out[key] = isSecretSettingKey(key) && value ? "********" : value;
  }
  return out;
}
