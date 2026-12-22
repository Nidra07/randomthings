import { type DB, newId, nowIso, tx } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";
import { getNumberSetting } from "@/lib/settings";

export type CustomerRow = {
  id: string;
  restaurant_id: string;
  name: string;
  phone: string;
  total_spend_paise: number;
  visits: number;
  points: number;
  tier: string;
};

export function computeTier(db: DB, restaurantId: string, totalSpendPaise: number): string {
  const silver = getNumberSetting(db, restaurantId, undefined, "loyalty.tier_silver_spend_paise", 500000);
  const gold = getNumberSetting(db, restaurantId, undefined, "loyalty.tier_gold_spend_paise", 1500000);
  if (totalSpendPaise >= gold) return "gold";
  if (totalSpendPaise >= silver) return "silver";
  return "new";
}

export function upsertCustomerByPhone(
  db: DB,
  restaurantId: string,
  input: { phone: string; name?: string; email?: string | null; marketingConsent?: boolean }
): CustomerRow {
  const phone = input.phone.trim();
  if (!/^\d{10}$/.test(phone)) throw badRequest("Customer phone must be 10 digits");
  const existing = db
    .prepare(`SELECT * FROM customers WHERE restaurant_id = ? AND phone = ? AND deleted_at IS NULL`)
    .get(restaurantId, phone) as CustomerRow | undefined;
  if (existing) {
    if (input.name && input.name.trim() && !existing.name) {
      db.prepare(`UPDATE customers SET name = ?, updated_at = ? WHERE id = ?`).run(input.name.trim(), nowIso(), existing.id);
      return { ...existing, name: input.name.trim() };
    }
    return existing;
  }
  const id = newId();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO customers (id, restaurant_id, name, phone, email, marketing_consent, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, restaurantId, input.name?.trim() || "Guest", phone, input.email ?? null, input.marketingConsent ? 1 : 0, ts, ts);
  return db.prepare(`SELECT * FROM customers WHERE id = ?`).get(id) as CustomerRow;
}

export function addLoyaltyPoints(
  db: DB,
  input: {
    restaurantId: string;
    customerId: string;
    deltaPoints: number;
    reason: "purchase" | "redemption" | "adjustment" | "signup" | "referral";
    refType?: string | null;
    refId?: string | null;
    note?: string | null;
    createdBy?: string | null;
  },
  opts: { withinTx?: boolean } = {}
): { balanceAfter: number } {
  const run = () => {
    const customer = db
      .prepare(`SELECT * FROM customers WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`)
      .get(input.customerId, input.restaurantId) as CustomerRow | undefined;
    if (!customer) throw notFound("Customer not found");
    const balance = customer.points + input.deltaPoints;
    if (balance < 0) throw badRequest("Insufficient loyalty points");
    db.prepare(`UPDATE customers SET points = ?, updated_at = ? WHERE id = ?`).run(balance, nowIso(), customer.id);
    db.prepare(
      `INSERT INTO loyalty_ledger (id, restaurant_id, customer_id, delta_points, balance_after, reason, ref_type, ref_id, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId(),
      input.restaurantId,
      customer.id,
      input.deltaPoints,
      balance,
      input.reason,
      input.refType ?? null,
      input.refId ?? null,
      input.note ?? null,
      input.createdBy ?? null,
      nowIso()
    );
    return { balanceAfter: balance };
  };
  return opts.withinTx ? run() : tx(db, run);
}

export function pointsForSpend(db: DB, restaurantId: string, outletId: string | undefined, totalPaise: number): number {
  const enabled = getNumberSetting(db, restaurantId, outletId, "loyalty.enabled", 1);
  if (!enabled) return 0;
  const per100 = getNumberSetting(db, restaurantId, outletId, "loyalty.earn_points_per_100_rupees", 1);
  return Math.floor(totalPaise / 10000) * per100;
}

export function redeemValuePaise(db: DB, restaurantId: string, outletId: string | undefined, points: number): number {
  const perPoint = getNumberSetting(db, restaurantId, outletId, "loyalty.redeem_paise_per_point", 100);
  return Math.max(0, Math.floor(points)) * perPoint;
}

export function recordCustomerPurchase(
  db: DB,
  input: { restaurantId: string; outletId?: string; customerId: string; amountPaise: number; billId?: string | null; userId?: string | null; withinTx?: boolean }
): { pointsEarned: number } {
  const run = () => {
    const customer = db
      .prepare(`SELECT * FROM customers WHERE id = ? AND restaurant_id = ?`)
      .get(input.customerId, input.restaurantId) as CustomerRow | undefined;
    if (!customer) return { pointsEarned: 0 };
    const spend = customer.total_spend_paise + input.amountPaise;
    const visits = customer.visits + 1;
    const tier = computeTier(db, input.restaurantId, spend);
    db.prepare(`UPDATE customers SET total_spend_paise = ?, visits = ?, tier = ?, updated_at = ? WHERE id = ?`).run(
      spend,
      visits,
      tier,
      nowIso(),
      customer.id
    );
    const pointsEarned = pointsForSpend(db, input.restaurantId, input.outletId, input.amountPaise);
    if (pointsEarned > 0) {
      addLoyaltyPoints(
        db,
        {
          restaurantId: input.restaurantId,
          customerId: customer.id,
          deltaPoints: pointsEarned,
          reason: "purchase",
          refType: "bill",
          refId: input.billId ?? null,
          createdBy: input.userId,
        },
        { withinTx: true }
      );
    }
    return { pointsEarned };
  };
  return input.withinTx ? run() : tx(db, run);
}
