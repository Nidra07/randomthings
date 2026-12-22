import { z } from "zod";
import { newId, nowIso, tx } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { authorize, readTenant } from "../guards";
import type { Route } from "../router";
import { addLoyaltyPoints, computeTier, upsertCustomerByPhone } from "../services/loyalty";

export const crmRoutes: Route[] = [
  {
    method: "GET",
    path: "/customers",
    handler: async (c) => {
      const t = authorize(c, "customers.view");
      const q = (c.query.get("q") || "").trim();
      const tier = c.query.get("tier") || "";
      const having = c.query.get("segment") || "";
      const rows = c.db
        .prepare(
          `SELECT * FROM customers WHERE restaurant_id = ? AND deleted_at IS NULL
             AND (? = '' OR name LIKE ? OR phone LIKE ? OR email LIKE ?)
             AND (? = '' OR tier = ?)
           ORDER BY total_spend_paise DESC, created_at DESC LIMIT 300`
        )
        .all(t.restaurantId, q, `%${q}%`, `%${q}%`, `%${q}%`, tier, tier) as { visits: number; total_spend_paise: number; marketing_consent: number; points: number; tier: string }[];
      let list = rows;
      if (having === "lapsed") list = rows.filter((r) => r.visits >= 1 && r.visits <= 2);
      if (having === "marketing") list = rows.filter((r) => r.marketing_consent === 1);
      if (having === "high_value") list = rows.filter((r) => r.total_spend_paise >= 500000);
      const tiers = {
        new: rows.filter((r) => r.tier === "new").length,
        silver: rows.filter((r) => r.tier === "silver").length,
        gold: rows.filter((r) => r.tier === "gold").length,
      };
      return { customers: list, tiers, total: rows.length };
    },
  },
  {
    method: "POST",
    path: "/customers",
    handler: async (c) => {
      const t = authorize(c, "customers.manage");
      const body = z
        .object({
          name: z.string().max(100).optional().default(""),
          phone: z.string().regex(/^\d{10}$/, "10-digit phone required"),
          email: z.string().email().optional().nullable(),
          birthday: z.string().max(10).optional().nullable(),
          marketingConsent: z.boolean().optional().default(false),
          notes: z.string().max(500).optional().nullable(),
        })
        .parse(c.body);
      const existing = c.db.prepare(`SELECT id FROM customers WHERE restaurant_id = ? AND phone = ? AND deleted_at IS NULL`).get(t.restaurantId, body.phone);
      if (existing) throw badRequest("A customer with this phone already exists");
      const customer = upsertCustomerByPhone(c.db, t.restaurantId, { phone: body.phone, name: body.name, email: body.email ?? null, marketingConsent: body.marketingConsent });
      c.db
        .prepare(`UPDATE customers SET birthday = ?, notes = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`)
        .run(body.birthday ?? null, body.notes ?? null, nowIso(), customer.id, t.restaurantId);
      return c.db.prepare(`SELECT * FROM customers WHERE id = ?`).get(customer.id);
    },
  },
  {
    method: "GET",
    path: "/customers/:id",
    handler: async (c) => {
      const t = authorize(c, "customers.view");
      const customer = c.db.prepare(`SELECT * FROM customers WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(c.params.id, t.restaurantId);
      if (!customer) throw notFound("Customer not found");
      const orders = c.db
        .prepare(`SELECT id, order_number, channel, status, total_paise, placed_at FROM orders WHERE customer_id = ? AND restaurant_id = ? ORDER BY placed_at DESC LIMIT 50`)
        .all(c.params.id, t.restaurantId);
      const bills = c.db
        .prepare(`SELECT id, bill_number, status, total_paise, issued_at FROM bills WHERE restaurant_id = ? AND customer_phone = ? ORDER BY issued_at DESC LIMIT 50`)
        .all(t.restaurantId, (customer as { phone: string }).phone);
      const ledger = c.db.prepare(`SELECT * FROM loyalty_ledger WHERE customer_id = ? AND restaurant_id = ? ORDER BY created_at DESC LIMIT 100`).all(c.params.id, t.restaurantId);
      return { ...(customer as object), orders, bills, ledger };
    },
  },
  {
    method: "PATCH",
    path: "/customers/:id",
    handler: async (c) => {
      const t = authorize(c, "customers.manage");
      const body = z
        .object({
          name: z.string().max(100).optional(),
          email: z.string().email().nullable().optional(),
          birthday: z.string().max(10).nullable().optional(),
          marketingConsent: z.boolean().optional(),
          notes: z.string().max(500).nullable().optional(),
        })
        .parse(c.body);
      const customer = c.db.prepare(`SELECT * FROM customers WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(c.params.id, t.restaurantId) as
        | Record<string, unknown>
        | undefined;
      if (!customer) throw notFound("Customer not found");
      c.db
        .prepare(`UPDATE customers SET name = ?, email = ?, birthday = ?, marketing_consent = ?, notes = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`)
        .run(
          body.name ?? customer.name,
          body.email !== undefined ? body.email : customer.email,
          body.birthday !== undefined ? body.birthday : customer.birthday,
          body.marketingConsent !== undefined ? (body.marketingConsent ? 1 : 0) : customer.marketing_consent,
          body.notes !== undefined ? body.notes : customer.notes,
          nowIso(),
          c.params.id,
          t.restaurantId
        );
      return c.db.prepare(`SELECT * FROM customers WHERE id = ?`).get(c.params.id);
    },
  },
  {
    method: "POST",
    path: "/customers/:id/points",
    handler: async (c) => {
      const t = authorize(c, "customers.manage", { entityType: "customer", entityId: c.params.id });
      const body = z.object({ deltaPoints: z.number().int().min(-1_000_000).max(1_000_000), note: z.string().max(300).optional() }).parse(c.body);
      if (body.deltaPoints === 0) throw badRequest("Points delta cannot be zero");
      return addLoyaltyPoints(c.db, {
        restaurantId: t.restaurantId,
        customerId: c.params.id,
        deltaPoints: body.deltaPoints,
        reason: "adjustment",
        note: body.note ?? null,
        createdBy: t.userId,
      });
    },
  },
  {
    method: "GET",
    path: "/loyalty/ledger",
    handler: async (c) => {
      const t = authorize(c, "customers.view");
      const customerId = c.query.get("customerId") || "";
      return c.db
        .prepare(
          `SELECT l.*, cu.name AS customer_name, cu.phone AS customer_phone FROM loyalty_ledger l JOIN customers cu ON cu.id = l.customer_id
           WHERE l.restaurant_id = ? AND (? = '' OR l.customer_id = ?) ORDER BY l.created_at DESC LIMIT 200`
        )
        .all(t.restaurantId, customerId, customerId);
    },
  },
  {
    method: "GET",
    path: "/coupons",
    handler: async (c) => {
      const t = authorize(c, "customers.view");
      return c.db.prepare(`SELECT * FROM coupons WHERE restaurant_id = ? ORDER BY created_at DESC`).all(t.restaurantId);
    },
  },
  {
    method: "POST",
    path: "/coupons",
    handler: async (c) => {
      const t = authorize(c, "customers.manage");
      const body = z
        .object({
          code: z.string().min(2).max(30).regex(/^[A-Za-z0-9_-]+$/, "Use letters, numbers, - or _"),
          kind: z.enum(["percent", "flat"]),
          value: z.number().int().positive(),
          minOrderPaise: z.number().int().min(0).optional().default(0),
          maxDiscountPaise: z.number().int().min(0).nullable().optional(),
          maxUses: z.number().int().min(1).nullable().optional(),
          validFrom: z.string().nullable().optional(),
          validTo: z.string().nullable().optional(),
          active: z.boolean().optional().default(true),
        })
        .parse(c.body);
      if (body.kind === "percent" && (body.value <= 0 || body.value > 10000)) throw badRequest("Percent discount must be 1-100%");
      const id = newId();
      c.db
        .prepare(
          `INSERT INTO coupons (id, restaurant_id, code, kind, value, min_order_paise, max_discount_paise, max_uses, active, valid_from, valid_to, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          t.restaurantId,
          body.code.trim().toUpperCase(),
          body.kind,
          body.value,
          body.minOrderPaise,
          body.maxDiscountPaise ?? null,
          body.maxUses ?? null,
          body.active ? 1 : 0,
          body.validFrom ?? null,
          body.validTo ?? null,
          nowIso()
        );
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "crm.coupon_created",
        entityType: "coupon",
        entityId: id,
        after: { code: body.code.trim().toUpperCase(), kind: body.kind, value: body.value, maxUses: body.maxUses ?? null },
      });
      return c.db.prepare(`SELECT * FROM coupons WHERE id = ?`).get(id);
    },
  },
  {
    method: "PATCH",
    path: "/coupons/:id",
    handler: async (c) => {
      const t = authorize(c, "customers.manage");
      const body = z.object({ active: z.boolean().optional(), maxUses: z.number().int().min(1).nullable().optional(), validTo: z.string().nullable().optional() }).parse(c.body);
      const coupon = c.db.prepare(`SELECT * FROM coupons WHERE id = ? AND restaurant_id = ?`).get(c.params.id, t.restaurantId) as
        | { id: string; active: number; max_uses: number | null; valid_to: string | null }
        | undefined;
      if (!coupon) throw notFound("Coupon not found");
      c.db
        .prepare(`UPDATE coupons SET active = ?, max_uses = ?, valid_to = ? WHERE id = ? AND restaurant_id = ?`)
        .run(
          body.active !== undefined ? (body.active ? 1 : 0) : coupon.active,
          body.maxUses !== undefined ? body.maxUses : coupon.max_uses,
          body.validTo !== undefined ? body.validTo : coupon.valid_to,
          coupon.id,
          t.restaurantId
        );
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "crm.coupon_updated",
        entityType: "coupon",
        entityId: coupon.id,
        before: { active: !!coupon.active, maxUses: coupon.max_uses, validTo: coupon.valid_to },
        after: {
          active: body.active !== undefined ? body.active : !!coupon.active,
          maxUses: body.maxUses !== undefined ? body.maxUses : coupon.max_uses,
          validTo: body.validTo !== undefined ? body.validTo : coupon.valid_to,
        },
      });
      return c.db.prepare(`SELECT * FROM coupons WHERE id = ?`).get(coupon.id);
    },
  },
  {
    method: "GET",
    path: "/campaigns",
    handler: async (c) => {
      const t = authorize(c, "customers.view");
      return c.db.prepare(`SELECT * FROM campaigns WHERE restaurant_id = ? ORDER BY created_at DESC`).all(t.restaurantId);
    },
  },
  {
    method: "POST",
    path: "/campaigns",
    handler: async (c) => {
      const t = authorize(c, "customers.manage");
      const body = z.object({ name: z.string().min(1).max(100), message: z.string().min(1).max(1000), segment: z.enum(["all", "new", "silver", "gold", "marketing", "lapsed"]).default("all") }).parse(c.body);
      const id = newId();
      c.db
        .prepare(`INSERT INTO campaigns (id, restaurant_id, name, message, segment, status, created_at) VALUES (?, ?, ?, ?, ?, 'draft', ?)`)
        .run(id, t.restaurantId, body.name.trim(), body.message, body.segment, nowIso());
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "crm.campaign_created",
        entityType: "campaign",
        entityId: id,
        after: { name: body.name.trim(), segment: body.segment },
      });
      return c.db.prepare(`SELECT * FROM campaigns WHERE id = ?`).get(id);
    },
  },
  {
    method: "POST",
    path: "/campaigns/:id/send",
    handler: async (c) => {
      const t = authorize(c, "customers.manage");
      const campaign = c.db.prepare(`SELECT * FROM campaigns WHERE id = ? AND restaurant_id = ?`).get(c.params.id, t.restaurantId) as
        | { id: string; segment: string; status: string }
        | undefined;
      if (!campaign) throw notFound("Campaign not found");
      if (campaign.status === "sent") throw badRequest("Campaign already sent");
      const recipients = (
        campaign.segment === "marketing"
          ? c.db.prepare(`SELECT COUNT(*) AS c FROM customers WHERE restaurant_id = ? AND deleted_at IS NULL AND marketing_consent = 1`).get(t.restaurantId)
          : campaign.segment === "all"
            ? c.db.prepare(`SELECT COUNT(*) AS c FROM customers WHERE restaurant_id = ? AND deleted_at IS NULL`).get(t.restaurantId)
            : c.db.prepare(`SELECT COUNT(*) AS c FROM customers WHERE restaurant_id = ? AND deleted_at IS NULL AND tier = ?`).get(t.restaurantId, campaign.segment)
      ) as { c: number };
      // No SMS/WhatsApp provider is connected in local mode; the send is recorded and queued as a notification.
      c.db.prepare(`UPDATE campaigns SET status = 'sent', sent_count = ? WHERE id = ?`).run(recipients.c, campaign.id);
      c.db
        .prepare(`INSERT INTO notifications (id, restaurant_id, type, title, body, created_at) VALUES (?, ?, 'campaign', ?, ?, ?)`)
        .run(newId(), t.restaurantId, `Campaign sent: ${campaign.segment}`, `${recipients.c} customers queued (local mode - connect SMS/WhatsApp to deliver)`, nowIso());
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "crm.campaign_sent",
        entityType: "campaign",
        entityId: campaign.id,
        after: { segment: campaign.segment, sentCount: recipients.c, localMode: true },
      });
      return { ok: true, sentCount: recipients.c, localMode: true };
    },
  },
  {
    method: "GET",
    path: "/feedback",
    handler: async (c) => {
      const t = readTenant(c);
      const rows = c.db.prepare(`SELECT * FROM feedback WHERE restaurant_id = ? AND outlet_id = ? ORDER BY created_at DESC LIMIT 200`).all(t.restaurantId, t.outletId) as { rating: number }[];
      const avg = rows.length ? rows.reduce((a, r) => a + r.rating, 0) / rows.length : 0;
      return { feedback: rows, average_rating: Number(avg.toFixed(2)), count: rows.length };
    },
  },
  {
    method: "GET",
    path: "/leads",
    handler: async (c) => {
      const t = readTenant(c);
      return c.db.prepare(`SELECT * FROM leads WHERE restaurant_id = ? AND outlet_id = ? ORDER BY created_at DESC LIMIT 200`).all(t.restaurantId, t.outletId);
    },
  },
  {
    method: "PATCH",
    path: "/leads/:id",
    handler: async (c) => {
      const t = authorize(c, "customers.manage");
      const body = z.object({ status: z.enum(["new", "contacted", "converted", "lost"]) }).parse(c.body);
      const res = c.db.prepare(`UPDATE leads SET status = ? WHERE id = ? AND restaurant_id = ?`).run(body.status, c.params.id, t.restaurantId);
      if (res.changes === 0) throw notFound("Lead not found");
      return c.db.prepare(`SELECT * FROM leads WHERE id = ?`).get(c.params.id);
    },
  },
  {
    method: "GET",
    path: "/loyalty/summary",
    handler: async (c) => {
      const t = authorize(c, "customers.view");
      const rows = c.db.prepare(`SELECT * FROM customers WHERE restaurant_id = ? AND deleted_at IS NULL`).all(t.restaurantId) as { points: number; total_spend_paise: number; tier: string }[];
      return {
        customers: rows.length,
        points_outstanding: rows.reduce((a, r) => a + r.points, 0),
        lifetime_spend_paise: rows.reduce((a, r) => a + r.total_spend_paise, 0),
        tiers: {
          new: rows.filter((r) => r.tier === "new").length,
          silver: rows.filter((r) => r.tier === "silver").length,
          gold: rows.filter((r) => r.tier === "gold").length,
        },
        silver_threshold_paise: 500000,
        nextTier: computeTier(c.db, t.restaurantId, 0),
      };
    },
  },
];
