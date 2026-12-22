import { z } from "zod";
import { newId, nowIso } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";
import { writeAudit, notify } from "@/lib/audit";
import { requirePlatformAdmin } from "../guards";
import type { Route } from "../router";
import { seedPlans } from "../services/restaurant";
import { financialYearFor } from "../services/billing";

export const platformRoutes: Route[] = [
  {
    method: "GET",
    path: "/platform/overview",
    handler: async (c) => {
      const auth = requirePlatformAdmin(c);
      const restaurants = c.db
        .prepare(
          `SELECT r.id, r.name, r.slug, r.status, r.city, r.created_at,
                  s.plan_code, s.status AS subscription_status, s.trial_ends_at, s.current_period_end,
                  (SELECT COUNT(*) FROM outlets o WHERE o.restaurant_id = r.id AND o.deleted_at IS NULL) AS outlets,
                  (SELECT COUNT(*) FROM memberships m WHERE m.restaurant_id = r.id AND m.active = 1) AS staff,
                  (SELECT COUNT(*) FROM orders ord WHERE ord.restaurant_id = r.id) AS orders_total,
                  (SELECT COALESCE(SUM(b.total_paise),0) FROM bills b WHERE b.restaurant_id = r.id AND b.status = 'paid') AS gmv_paise
           FROM restaurants r LEFT JOIN subscriptions s ON s.restaurant_id = r.id
           WHERE r.deleted_at IS NULL ORDER BY r.created_at DESC`
        )
        .all() as { status: string; plan_code: string | null; subscription_status: string | null; gmv_paise: number }[];
      const plans = c.db.prepare(`SELECT * FROM plans`).all() as { code: string; price_paise: number }[];
      const mrr = restaurants.reduce((a, r) => {
        if (r.subscription_status !== "active") return a;
        const plan = plans.find((p) => p.code === r.plan_code);
        return a + (plan?.price_paise ?? 0);
      }, 0);
      return {
        admin: { id: auth.user.id, name: auth.user.name },
        totals: {
          restaurants: restaurants.length,
          active: restaurants.filter((r) => r.status === "active").length,
          suspended: restaurants.filter((r) => r.status === "suspended").length,
          trials: restaurants.filter((r) => r.subscription_status === "trial").length,
          mrr_paise: mrr,
          gmv_paise: restaurants.reduce((a, r) => a + r.gmv_paise, 0),
        },
        restaurants,
        plans,
      };
    },
  },
  {
    method: "GET",
    path: "/platform/restaurants",
    handler: async (c) => {
      requirePlatformAdmin(c);
      const q = `%${(c.query.get("q") || "").trim()}%`;
      return c.db
        .prepare(
          `SELECT r.*, s.plan_code, s.status AS subscription_status, s.trial_ends_at, s.current_period_end
           FROM restaurants r LEFT JOIN subscriptions s ON s.restaurant_id = r.id
           WHERE r.deleted_at IS NULL AND (r.name LIKE ? OR r.slug LIKE ? OR r.city LIKE ?)
           ORDER BY r.created_at DESC`
        )
        .all(q, q, q);
    },
  },
  {
    method: "GET",
    path: "/platform/restaurants/:id",
    handler: async (c) => {
      requirePlatformAdmin(c);
      const restaurant = c.db.prepare(`SELECT * FROM restaurants WHERE id = ? AND deleted_at IS NULL`).get(c.params.id);
      if (!restaurant) throw notFound("Restaurant not found");
      const outlets = c.db.prepare(`SELECT * FROM outlets WHERE restaurant_id = ? AND deleted_at IS NULL`).all(c.params.id);
      const subscription = c.db.prepare(`SELECT * FROM subscriptions WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 1`).get(c.params.id);
      const staff = c.db
        .prepare(`SELECT m.role, m.active, u.name, u.email, u.phone FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.restaurant_id = ?`)
        .all(c.params.id);
      const stats = c.db
        .prepare(
          `SELECT (SELECT COUNT(*) FROM orders WHERE restaurant_id = ?) AS orders,
                  (SELECT COUNT(*) FROM bills WHERE restaurant_id = ?) AS bills,
                  (SELECT COALESCE(SUM(total_paise),0) FROM bills WHERE restaurant_id = ? AND status = 'paid') AS gmv_paise,
                  (SELECT COUNT(*) FROM menu_items WHERE restaurant_id = ? AND deleted_at IS NULL) AS menu_items`
        )
        .get(c.params.id, c.params.id, c.params.id, c.params.id);
      const invoices = c.db.prepare(`SELECT * FROM platform_invoices WHERE restaurant_id = ? ORDER BY issued_at DESC`).all(c.params.id);
      return { restaurant, outlets, subscription, staff, stats, invoices };
    },
  },
  {
    method: "GET",
    path: "/platform/restaurants/:id/menu",
    handler: async (c) => {
      requirePlatformAdmin(c);
      const outlet = c.db.prepare(`SELECT id FROM outlets WHERE restaurant_id = ? ORDER BY is_default DESC LIMIT 1`).get(c.params.id) as { id: string } | undefined;
      const items = c.db
        .prepare(
          `SELECT i.id, i.name, i.price_paise, COALESCE(ov.price_paise, i.price_paise) AS effective_price_paise, i.available, COALESCE(ov.available, i.available) AS effective_available,
                  c.name AS category_name, i.kind
           FROM menu_items i LEFT JOIN categories c ON c.id = i.category_id
           LEFT JOIN outlet_item_overrides ov ON ov.item_id = i.id AND ov.outlet_id = ?
           WHERE i.restaurant_id = ? AND i.deleted_at IS NULL ORDER BY c.name, i.name`
        )
        .all(outlet?.id ?? "", c.params.id);
      return { items };
    },
  },
  {
    method: "PATCH",
    path: "/platform/restaurants/:id",
    handler: async (c) => {
      const auth = requirePlatformAdmin(c);
      const body = z.object({ status: z.enum(["active", "suspended", "read_only"]), reason: z.string().max(300).optional() }).parse(c.body);
      const restaurant = c.db.prepare(`SELECT * FROM restaurants WHERE id = ? AND deleted_at IS NULL`).get(c.params.id) as
        | { id: string; status: string; name: string }
        | undefined;
      if (!restaurant) throw notFound("Restaurant not found");
      c.db.prepare(`UPDATE restaurants SET status = ?, updated_at = ? WHERE id = ?`).run(body.status, nowIso(), restaurant.id);
      writeAudit(c.db, {
        restaurantId: restaurant.id,
        actorUserId: auth.user.id,
        actorRole: "platform_admin",
        action: "platform.restaurant_status",
        entityType: "restaurant",
        entityId: restaurant.id,
        before: { status: restaurant.status },
        after: { status: body.status },
        reason: body.reason ?? null,
      });
      notify(c.db, {
        restaurantId: restaurant.id,
        type: "account",
        title: `Account status: ${body.status.replace("_", " ")}`,
        body: body.reason || "",
      });
      return c.db.prepare(`SELECT id, name, slug, status, updated_at FROM restaurants WHERE id = ?`).get(restaurant.id);
    },
  },
  {
    method: "GET",
    path: "/platform/plans",
    handler: async (c) => {
      requirePlatformAdmin(c);
      return c.db.prepare(`SELECT * FROM plans ORDER BY price_paise ASC`).all();
    },
  },
  {
    method: "PATCH",
    path: "/platform/plans/:code",
    handler: async (c) => {
      const auth = requirePlatformAdmin(c);
      seedPlans(c.db);
      const body = z
        .object({
          name: z.string().min(2).max(60).optional(),
          pricePaise: z.number().int().min(0).max(100_000_000).optional(),
          features: z.array(z.string().max(80)).optional(),
          active: z.boolean().optional(),
        })
        .parse(c.body);
      const plan = c.db.prepare(`SELECT * FROM plans WHERE code = ?`).get(c.params.code) as
        | { code: string; name: string; price_paise: number; features_json: string; active: number }
        | undefined;
      if (!plan) throw notFound("Plan not found");
      c.db
        .prepare(`UPDATE plans SET name = ?, price_paise = ?, features_json = ?, active = ? WHERE code = ?`)
        .run(
          body.name ?? plan.name,
          body.pricePaise ?? plan.price_paise,
          body.features ? JSON.stringify(body.features) : plan.features_json,
          body.active != null ? (body.active ? 1 : 0) : plan.active,
          plan.code
        );
      const auditRestaurantId =
        auth.restaurantId ??
        (c.db.prepare(`SELECT id FROM restaurants WHERE deleted_at IS NULL ORDER BY created_at ASC LIMIT 1`).get() as { id: string } | undefined)?.id;
      if (auditRestaurantId) {
        writeAudit(c.db, {
          restaurantId: auditRestaurantId,
          actorUserId: auth.user.id,
          actorRole: "platform_admin",
          action: "platform.plan_updated",
          entityType: "plan",
          entityId: plan.code,
          before: { name: plan.name, pricePaise: plan.price_paise, features: plan.features_json, active: plan.active },
          after: body,
        });
      }
      return c.db.prepare(`SELECT * FROM plans WHERE code = ?`).get(plan.code);
    },
  },
  {
    method: "POST",
    path: "/platform/restaurants/:id/subscription/invoice",
    handler: async (c) => {
      const auth = requirePlatformAdmin(c);
      const body = z.object({ planCode: z.enum(["starter", "growth", "pro"]), months: z.number().int().min(1).max(36).optional().default(1) }).parse(c.body);
      const restaurant = c.db.prepare(`SELECT id FROM restaurants WHERE id = ? AND deleted_at IS NULL`).get(c.params.id) as { id: string } | undefined;
      if (!restaurant) throw notFound("Restaurant not found");
      const plan = c.db.prepare(`SELECT * FROM plans WHERE code = ?`).get(body.planCode) as { code: string; price_paise: number } | undefined;
      if (!plan) throw notFound("Plan not found");
      const amount = plan.price_paise * body.months;
      const fy = financialYearFor(new Date());
      const count = c.db.prepare(`SELECT COUNT(*) AS c FROM platform_invoices WHERE number LIKE ?`).get(`SUB/${fy}/%`) as { c: number };
      const number = `SUB/${fy}/${String(count.c + 1).padStart(4, "0")}`;
      const invoiceId = newId();
      const ts = nowIso();
      let sub = c.db.prepare(`SELECT * FROM subscriptions WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 1`).get(restaurant.id) as
        | { id: string; current_period_end: string | null }
        | undefined;
      if (!sub) {
        sub = { id: newId(), current_period_end: null };
        c.db
          .prepare(`INSERT INTO subscriptions (id, restaurant_id, plan_code, status, trial_ends_at, current_period_start, current_period_end, created_at, updated_at) VALUES (?, ?, ?, 'trial', NULL, NULL, NULL, ?, ?)`)
          .run(sub.id, restaurant.id, plan.code, ts, ts);
      }
      const start = new Date();
      const baseEnd = sub.current_period_end && new Date(sub.current_period_end).getTime() > start.getTime() ? new Date(sub.current_period_end) : start;
      const end = new Date(baseEnd);
      end.setUTCMonth(end.getUTCMonth() + body.months);
      c.db
        .prepare(`INSERT INTO platform_invoices (id, restaurant_id, subscription_id, number, amount_paise, status, issued_at, paid_at) VALUES (?, ?, ?, ?, ?, 'paid', ?, ?)`)
        .run(invoiceId, restaurant.id, sub.id, number, amount, ts, ts);
      c.db
        .prepare(`UPDATE subscriptions SET plan_code = ?, status = 'active', current_period_start = ?, current_period_end = ?, updated_at = ? WHERE id = ?`)
        .run(plan.code, start.toISOString(), end.toISOString(), ts, sub.id);
      c.db.prepare(`UPDATE restaurants SET status = 'active', updated_at = ? WHERE id = ? AND status = 'read_only'`).run(ts, restaurant.id);
      writeAudit(c.db, {
        restaurantId: restaurant.id,
        actorUserId: auth.user.id,
        actorRole: "platform_admin",
        action: "platform.subscription_renewed",
        entityType: "subscription",
        entityId: sub.id,
        after: { planCode: plan.code, months: body.months, amountPaise: amount, invoice: number },
      });
      return { invoice: c.db.prepare(`SELECT * FROM platform_invoices WHERE id = ?`).get(invoiceId), subscription: c.db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(sub.id) };
    },
  },
  {
    method: "PATCH",
    path: "/platform/restaurants/:id/subscription",
    handler: async (c) => {
      const auth = requirePlatformAdmin(c);
      const body = z
        .object({
          planCode: z.enum(["starter", "growth", "pro"]).optional(),
          status: z.enum(["trial", "active", "past_due", "cancelled"]).optional(),
          currentPeriodEnd: z.string().optional(),
          trialEndsAt: z.string().optional(),
        })
        .parse(c.body);
      const sub = c.db.prepare(`SELECT * FROM subscriptions WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 1`).get(c.params.id) as
        | { id: string; plan_code: string; status: string; current_period_end: string | null; trial_ends_at: string | null }
        | undefined;
      if (!sub) throw notFound("Subscription not found");
      c.db
        .prepare(`UPDATE subscriptions SET plan_code = ?, status = ?, current_period_end = ?, trial_ends_at = ?, updated_at = ? WHERE id = ?`)
        .run(
          body.planCode ?? sub.plan_code,
          body.status ?? sub.status,
          body.currentPeriodEnd ?? sub.current_period_end,
          body.trialEndsAt ?? sub.trial_ends_at,
          nowIso(),
          sub.id
        );
      writeAudit(c.db, {
        restaurantId: c.params.id,
        actorUserId: auth.user.id,
        actorRole: "platform_admin",
        action: "platform.subscription_updated",
        entityType: "subscription",
        entityId: sub.id,
        before: { planCode: sub.plan_code, status: sub.status, trialEndsAt: sub.trial_ends_at, currentPeriodEnd: sub.current_period_end },
        after: body,
      });
      return c.db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(sub.id);
    },
  },
  {
    method: "GET",
    path: "/platform/announcements",
    handler: async (c) => {
      requirePlatformAdmin(c);
      return c.db.prepare(`SELECT * FROM platform_announcements ORDER BY created_at DESC LIMIT 50`).all();
    },
  },
  {
    method: "POST",
    path: "/platform/announcements",
    handler: async (c) => {
      requirePlatformAdmin(c);
      const body = z.object({ title: z.string().min(2).max(120), body: z.string().max(2000).optional().default("") }).parse(c.body);
      const id = newId();
      c.db.prepare(`INSERT INTO platform_announcements (id, title, body, created_at) VALUES (?, ?, ?, ?)`).run(id, body.title.trim(), body.body, nowIso());
      return c.db.prepare(`SELECT * FROM platform_announcements WHERE id = ?`).get(id);
    },
  },
  {
    method: "DELETE",
    path: "/platform/announcements/:id",
    handler: async (c) => {
      requirePlatformAdmin(c);
      c.db.prepare(`DELETE FROM platform_announcements WHERE id = ?`).run(c.params.id);
      return { ok: true };
    },
  },
  {
    method: "GET",
    path: "/platform/activity",
    handler: async (c) => {
      requirePlatformAdmin(c);
      const restaurantId = (c.query.get("restaurantId") || "").trim() || null;
      const action = `%${(c.query.get("action") || "").trim()}%`;
      const limitRaw = Number(c.query.get("limit") || 100);
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 500) : 100;
      return c.db
        .prepare(
          `SELECT a.*, r.name AS restaurant_name, u.name AS actor_name FROM audit_log a
           LEFT JOIN restaurants r ON r.id = a.restaurant_id LEFT JOIN users u ON u.id = a.actor_user_id
           WHERE (? IS NULL OR a.restaurant_id = ?) AND (? = '%%' OR a.action LIKE ?)
           ORDER BY a.created_at DESC LIMIT ?`
        )
        .all(restaurantId, restaurantId, action, action, limit);
    },
  },
  {
    method: "GET",
    path: "/platform/feature-flags",
    handler: async (c) => {
      requirePlatformAdmin(c);
      return c.db.prepare(`SELECT * FROM feature_flags ORDER BY key`).all();
    },
  },
  {
    method: "PUT",
    path: "/platform/feature-flags/:key",
    handler: async (c) => {
      const auth = requirePlatformAdmin(c);
      const body = z
        .object({
          description: z.string().max(300).optional().default(""),
          enabled: z.boolean(),
          rolloutPercent: z.number().int().min(0).max(100).optional().default(0),
        })
        .parse(c.body);
      const key = c.params.key.trim();
      if (!/^[a-z0-9][a-z0-9._-]{1,79}$/i.test(key)) throw badRequest("Invalid flag key");
      const existing = c.db.prepare(`SELECT id FROM feature_flags WHERE key = ?`).get(key) as { id: string } | undefined;
      const ts = nowIso();
      if (existing) {
        c.db
          .prepare(`UPDATE feature_flags SET description = ?, enabled = ?, rollout_percent = ?, updated_by = ?, updated_at = ? WHERE id = ?`)
          .run(body.description, body.enabled ? 1 : 0, body.rolloutPercent, auth.user.id, ts, existing.id);
      } else {
        c.db
          .prepare(
            `INSERT INTO feature_flags (id, key, description, enabled, rollout_percent, updated_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(newId(), key, body.description, body.enabled ? 1 : 0, body.rolloutPercent, auth.user.id, ts, ts);
      }
      const auditRestaurantId =
        auth.restaurantId ??
        (c.db.prepare(`SELECT id FROM restaurants WHERE deleted_at IS NULL ORDER BY created_at ASC LIMIT 1`).get() as { id: string } | undefined)?.id;
      if (auditRestaurantId) {
        writeAudit(c.db, {
          restaurantId: auditRestaurantId,
          actorUserId: auth.user.id,
          actorRole: "platform_admin",
          action: "platform.feature_flag_updated",
          entityType: "feature_flag",
          entityId: key,
          after: { enabled: body.enabled, rolloutPercent: body.rolloutPercent, description: body.description },
        });
      }
      return c.db.prepare(`SELECT * FROM feature_flags WHERE key = ?`).get(key);
    },
  },
  {
    method: "GET",
    path: "/platform/expenses",
    handler: async (c) => {
      requirePlatformAdmin(c);
      const from = c.query.get("from");
      const to = c.query.get("to");
      return c.db
        .prepare(
          `SELECT * FROM platform_expenses
           WHERE (? IS NULL OR spent_at >= ?) AND (? IS NULL OR spent_at <= ?)
           ORDER BY spent_at DESC LIMIT 500`
        )
        .all(from, from, to, to);
    },
  },
  {
    method: "POST",
    path: "/platform/expenses",
    handler: async (c) => {
      const auth = requirePlatformAdmin(c);
      const body = z
        .object({
          restaurantId: z.string().nullable().optional(),
          outletId: z.string().nullable().optional(),
          category: z.string().trim().min(1).max(60),
          description: z.string().max(500).optional().default(""),
          amountPaise: z.number().int().positive().max(10_000_000_000),
          spentAt: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional(),
        })
        .parse(c.body);
      if (body.restaurantId) {
        const r = c.db.prepare(`SELECT id FROM restaurants WHERE id = ?`).get(body.restaurantId);
        if (!r) throw notFound("Restaurant not found");
      }
      const id = newId();
      const ts = nowIso();
      const spentAt = body.spentAt ?? ts;
      c.db
        .prepare(
          `INSERT INTO platform_expenses (id, restaurant_id, outlet_id, category, description, amount_paise, spent_at, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, body.restaurantId ?? null, body.outletId ?? null, body.category, body.description, body.amountPaise, spentAt, auth.user.id, ts, ts);
      if (body.restaurantId) {
        writeAudit(c.db, {
          restaurantId: body.restaurantId,
          outletId: body.outletId ?? null,
          actorUserId: auth.user.id,
          action: "platform.expense_recorded",
          entityType: "platform_expense",
          entityId: id,
          after: { category: body.category, amountPaise: body.amountPaise },
        });
      }
      return c.db.prepare(`SELECT * FROM platform_expenses WHERE id = ?`).get(id);
    },
  },
  {
    method: "DELETE",
    path: "/platform/expenses/:id",
    handler: async (c) => {
      requirePlatformAdmin(c);
      const row = c.db.prepare(`SELECT id FROM platform_expenses WHERE id = ?`).get(c.params.id);
      if (!row) throw notFound("Expense not found");
      c.db.prepare(`DELETE FROM platform_expenses WHERE id = ?`).run(c.params.id);
      return { ok: true };
    },
  },
  {
    method: "GET",
    path: "/announcements",
    auth: "public",
    handler: async (c) => {
      return c.db.prepare(`SELECT * FROM platform_announcements ORDER BY created_at DESC LIMIT 5`).all();
    },
  },
];

export { badRequest };
