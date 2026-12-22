import { z } from "zod";
import { newId, nowIso, tx } from "@/lib/db";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { writeAudit, notify } from "@/lib/audit";
import { getNumberSetting, getSetting } from "@/lib/settings";
import { randomToken, hmac } from "@/lib/crypto";
import nodeCrypto from "node:crypto";
import { authorize, authorizeManagerPin, readTenant, asString } from "../guards";
import type { Route } from "../router";
import { pagination } from "../api";
import { createPrinter, createStation, stationPrinter, PRINTER_TYPES, STATION_KINDS } from "../services/kitchen";
import {
  createOrder,
  getOrderDetail,
  setOrderStatus,
  addOrderRound,
  updateKotStatus,
  resolveLines,
  type LineInput,
} from "../services/orders";

const lineSchema = z.object({
  itemId: z.string().nullable().optional(),
  name: z.string().max(120).optional(),
  pricePaise: z.number().int().min(0).optional(),
  qty: z.number().int().min(1).max(999),
  variantId: z.string().nullable().optional(),
  modifiers: z.array(z.object({ id: z.string().optional(), name: z.string().max(80), pricePaise: z.number().int().min(0).optional() })).optional(),
  notes: z.string().max(300).optional().nullable(),
  taxRateBps: z.number().int().min(0).max(2800).optional(),
});

const createOrderSchema = z.object({
  channel: z.enum(["dine_in", "takeaway", "delivery"]),
  tableId: z.string().nullable().optional(),
  tableSessionId: z.string().nullable().optional(),
  customerId: z.string().nullable().optional(),
  customerName: z.string().max(100).optional(),
  customerPhone: z.string().max(15).optional(),
  lines: z.array(lineSchema).min(1).max(100),
  discountPaise: z.number().int().min(0).optional(),
  couponCode: z.string().max(40).nullable().optional(),
  redeemPoints: z.number().int().min(0).optional(),
  notes: z.string().max(500).nullable().optional(),
  deliveryAddress: z.string().max(500).nullable().optional(),
  deliveryPincode: z.string().max(10).nullable().optional(),
  deliveryLat: z.number().nullable().optional(),
  deliveryLng: z.number().nullable().optional(),
  scheduledFor: z.string().max(40).nullable().optional(),
  idempotencyKey: z.string().max(80).nullable().optional(),
  allowCustomLines: z.boolean().optional(),
  source: z.enum(["pos", "phone"]).optional(),
});

export const orderRoutes: Route[] = [
  {
    method: "GET",
    path: "/orders",
    handler: async (c) => {
      const t = readTenant(c);
      const { limit, offset } = pagination(c.query, 50, 200);
      const statusParam = c.query.get("status") || "";
      const filters: string[] = ["o.restaurant_id = ?", "o.deleted_at IS NULL"];
      const params: (string | number)[] = [t.restaurantId];
      if (c.query.get("outletId") && c.query.get("outletId") === "all") {
        if (t.role !== "owner" && t.role !== "manager") throw forbidden("Only owners and managers can view all outlets");
      } else {
        filters.push("o.outlet_id = ?");
        params.push(t.outletId);
      }
      if (statusParam === "active") {
        filters.push("o.status IN ('pending_approval','placed','accepted','preparing','ready','served')");
      } else if (statusParam) {
        const list = statusParam.split(",").filter(Boolean);
        if (list.length > 0) {
          filters.push(`o.status IN (${list.map(() => "?").join(",")})`);
          params.push(...list);
        }
      }
      if (c.query.get("channel")) {
        filters.push("o.channel = ?");
        params.push(c.query.get("channel")!);
      }
      if (c.query.get("date") && /^\d{4}-\d{2}-\d{2}$/.test(c.query.get("date")!)) {
        const from = `${c.query.get("date")}T00:00:00.000Z`;
        const d = new Date(from);
        d.setUTCDate(d.getUTCDate() + 1);
        filters.push("o.placed_at >= ? AND o.placed_at < ?");
        params.push(from, d.toISOString());
      }
      if (c.query.get("tableSessionId")) {
        filters.push("o.table_session_id = ?");
        params.push(c.query.get("tableSessionId")!);
      }
      const q = (c.query.get("q") || "").trim();
      if (q) {
        filters.push("(o.order_number LIKE ? OR o.customer_name LIKE ? OR o.customer_phone LIKE ?)");
        params.push(`%${q}%`, `%${q}%`, `%${q}%`);
      }
      const rows = c.db
        .prepare(
          `SELECT o.*, t.name AS table_name,
                  (SELECT bill_number FROM bills b WHERE b.order_id = o.id AND b.restaurant_id = o.restaurant_id AND b.status NOT IN ('void','split') ORDER BY b.created_at DESC LIMIT 1) AS bill_number,
                  (SELECT status FROM bills b WHERE b.order_id = o.id AND b.restaurant_id = o.restaurant_id AND b.status NOT IN ('void','split') ORDER BY b.created_at DESC LIMIT 1) AS bill_status,
                  (SELECT id FROM bills b WHERE b.order_id = o.id AND b.restaurant_id = o.restaurant_id AND b.status NOT IN ('void','split') ORDER BY b.created_at DESC LIMIT 1) AS bill_id
           FROM orders o LEFT JOIN dining_tables t ON t.id = o.table_id
           WHERE ${filters.join(" AND ")}
           ORDER BY o.placed_at DESC LIMIT ? OFFSET ?`
        )
        .all(...params, limit, offset) as { id: string }[];
      const total = c.db
        .prepare(`SELECT COUNT(*) AS c FROM orders o WHERE ${filters.join(" AND ")}`)
        .get(...params) as { c: number };
      const counts = c.db
        .prepare(`SELECT status, COUNT(*) AS c FROM orders WHERE restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL AND status IN ('pending_approval','placed','accepted','preparing','ready','served') GROUP BY status`)
        .all(t.restaurantId, t.outletId);
      return { orders: rows, total: total.c, counts };
    },
  },
  {
    method: "POST",
    path: "/orders",
    handler: async (c) => {
      const body = createOrderSchema.parse(c.body);
      const hasDiscount = (body.discountPaise ?? 0) > 0 || !!body.couponCode || (body.redeemPoints ?? 0) > 0;
      let t;
      if (hasDiscount) {
        t = authorize(c, "orders.discount", { entityType: "order", reason: "Discount/coupon on new order" });
      } else {
        t = authorize(c, "orders.create");
      }
      // Threshold: discount above configured percent needs a manager PIN even for roles that can discount.
      if ((body.discountPaise ?? 0) > 0) {
        const resolved = resolveLines(c.db, t.restaurantId, t.outletId, body.lines as LineInput[], { allowCustom: !!body.allowCustomLines });
        const subtotal = resolved.reduce((a, l) => a + l.grossPaise, 0);
        const maxPct = getNumberSetting(c.db, t.restaurantId, t.outletId, "orders.max_discount_percent", 50);
        if (subtotal > 0 && (body.discountPaise! * 10000) / subtotal > maxPct * 100) {
          if (t.role !== "owner") {
            authorizeManagerPin(c, `Discount above ${maxPct}% requires manager approval`);
          }
        }
      }
      const hasCustomLines = body.lines.some((l) => !l.itemId);
      if (body.allowCustomLines || hasCustomLines) {
        if (!body.allowCustomLines) throw badRequest("Menu item is required on each line");
        if (t.role !== "owner") authorizeManagerPin(c, "Custom-priced lines require manager approval");
      }
      const order = createOrder(c.db, t.restaurantId, t.outletId, {
        ...body,
        lines: body.lines as LineInput[],
        source: body.source || "pos",
        createdBy: t.userId,
        allowCustomLines: !!body.allowCustomLines,
      });
      if (hasCustomLines) {
        writeAudit(c.db, {
          restaurantId: t.restaurantId,
          outletId: t.outletId,
          actorUserId: t.userId,
          actorRole: t.role,
          action: "order.custom_lines",
          entityType: "order",
          entityId: order.id,
          after: {
            customLines: body.lines
              .filter((l) => !l.itemId)
              .map((l) => ({ name: l.name, pricePaise: l.pricePaise, qty: l.qty, taxRateBps: l.taxRateBps })),
          },
        });
      }
      return order;
    },
  },
  {
    method: "GET",
    path: "/orders/:id",
    handler: async (c) => {
      const t = readTenant(c);
      return getOrderDetail(c.db, t.restaurantId, c.params.id);
    },
  },
  {
    method: "PATCH",
    path: "/orders/:id/status",
    handler: async (c) => {
      const body = z.object({ status: z.enum(["placed", "accepted", "preparing", "ready", "served", "completed", "cancelled", "rejected"]), reason: z.string().max(300).optional() }).parse(c.body);
      let t;
      if (body.status === "cancelled" || body.status === "rejected") {
        t = authorize(c, "orders.cancel", { entityType: "order", entityId: c.params.id, reason: body.reason });
      } else {
        t = authorize(c, "orders.update_status", { entityType: "order", entityId: c.params.id });
      }
      if (t.role === "kitchen" && !["preparing", "ready"].includes(body.status)) {
        throw forbidden("Kitchen staff can only move orders to preparing or ready");
      }
      return setOrderStatus(c.db, t.restaurantId, t.outletId, c.params.id, body.status, {
        userId: t.userId,
        role: t.role,
        reason: body.reason,
      });
    },
  },
  {
    method: "POST",
    path: "/orders/:id/rounds",
    handler: async (c) => {
      const t = authorize(c, "orders.create");
      const body = z.object({ lines: z.array(lineSchema).min(1).max(50) }).parse(c.body);
      return addOrderRound(c.db, t.restaurantId, t.outletId, c.params.id, body.lines as LineInput[], t.userId);
    },
  },
  {
    method: "GET",
    path: "/stations",
    handler: async (c) => {
      const t = readTenant(c);
      const rows = c.db
        .prepare(`SELECT * FROM stations WHERE restaurant_id = ? AND outlet_id = ? ORDER BY created_at ASC, rowid ASC`)
        .all(t.restaurantId, t.outletId) as { id: string }[];
      const cats = c.db
        .prepare(`SELECT id, name, station_id FROM categories WHERE restaurant_id = ? AND deleted_at IS NULL AND station_id IS NOT NULL`)
        .all(t.restaurantId) as { id: string; name: string; station_id: string }[];
      return rows.map((s) => ({
        ...s,
        categories: cats.filter((cat) => cat.station_id === s.id).map((cat) => ({ id: cat.id, name: cat.name })),
      }));
    },
  },
  {
    method: "POST",
    path: "/stations",
    handler: async (c) => {
      const t = authorize(c, "settings.manage");
      const body = z
        .object({
          name: z.string().trim().min(1).max(80),
          kind: z.enum(STATION_KINDS).default("kitchen"),
          active: z.boolean().optional(),
          categoryIds: z.array(z.string()).max(200).optional(),
        })
        .parse(c.body);
      return createStation(c.db, t.restaurantId, t.outletId, body);
    },
  },
  {
    method: "GET",
    path: "/printers",
    handler: async (c) => {
      const t = readTenant(c);
      return c.db
        .prepare(
          `SELECT p.*, s.name AS station_name FROM printers p LEFT JOIN stations s ON s.id = p.station_id
           WHERE p.restaurant_id = ? AND p.outlet_id = ? ORDER BY p.created_at ASC`
        )
        .all(t.restaurantId, t.outletId);
    },
  },
  {
    method: "POST",
    path: "/printers",
    handler: async (c) => {
      const t = authorize(c, "settings.manage");
      const body = z
        .object({
          name: z.string().trim().min(1).max(80),
          type: z.enum(PRINTER_TYPES),
          paperWidthMm: z.union([z.literal(58), z.literal(80)]),
          stationId: z.string().min(1),
          address: z.string().max(200).optional(),
          active: z.boolean().optional(),
        })
        .parse(c.body);
      return createPrinter(c.db, t.restaurantId, t.outletId, body);
    },
  },
  {
    method: "PATCH",
    path: "/printers/:id",
    handler: async (c) => {
      const t = authorize(c, "settings.manage");
      const body = z.object({ active: z.boolean(), address: z.string().max(200).optional() }).parse(c.body);
      const printer = c.db.prepare(`SELECT * FROM printers WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`).get(c.params.id, t.restaurantId, t.outletId) as
        | { id: string; active: number; address: string }
        | undefined;
      if (!printer) throw notFound("Printer not found");
      c.db
        .prepare(`UPDATE printers SET active = ?, address = ?, updated_at = ? WHERE id = ?`)
        .run(body.active ? 1 : 0, body.address ?? printer.address, nowIso(), printer.id);
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "printer.updated",
        entityType: "printer",
        entityId: printer.id,
        before: { active: printer.active },
        after: { active: body.active ? 1 : 0 },
      });
      return c.db.prepare(`SELECT * FROM printers WHERE id = ?`).get(printer.id);
    },
  },
  {
    method: "GET",
    path: "/kots",
    handler: async (c) => {
      const t = readTenant(c);
      const stationId = c.query.get("stationId") || "";
      const status = c.query.get("status") || "active";
      const filters = ["k.restaurant_id = ?", "k.outlet_id = ?"];
      const params: string[] = [t.restaurantId, t.outletId];
      if (stationId) {
        filters.push("k.station_id = ?");
        params.push(stationId);
      }
      if (status === "active") {
        filters.push("k.status IN ('queued','preparing','ready')");
      } else if (status && status !== "all") {
        filters.push("k.status = ?");
        params.push(status);
      }
      const todayStart = new Date();
      todayStart.setUTCHours(0, 0, 0, 0);
      if (!c.query.get("all")) {
        filters.push("k.created_at >= ?");
        params.push(todayStart.toISOString());
      }
      const kots = c.db
        .prepare(
          `SELECT k.*, o.order_number, o.channel, o.token_number, o.status AS order_status, o.notes AS order_notes,
                  o.table_id, t.name AS table_name, s.name AS station_name
           FROM kots k
           JOIN orders o ON o.id = k.order_id
           LEFT JOIN dining_tables t ON t.id = o.table_id
           LEFT JOIN stations s ON s.id = k.station_id
           WHERE ${filters.join(" AND ")}
           ORDER BY CASE k.status WHEN 'queued' THEN 0 WHEN 'preparing' THEN 1 WHEN 'ready' THEN 2 ELSE 3 END, k.created_at ASC
           LIMIT 200`
        )
        .all(...params) as { id: string; created_at: string }[];
      const lines = c.db
        .prepare(`SELECT kl.* FROM kot_lines kl JOIN kots k ON k.id = kl.kot_id WHERE k.restaurant_id = ? AND k.outlet_id = ?`)
        .all(t.restaurantId, t.outletId) as { kot_id: string }[];
      const stations = c.db.prepare(`SELECT * FROM stations WHERE restaurant_id = ? AND outlet_id = ? AND active = 1`).all(t.restaurantId, t.outletId);
      return { kots: kots.map((k) => ({ ...k, lines: lines.filter((l) => l.kot_id === k.id) })), stations };
    },
  },
  {
    method: "PATCH",
    path: "/kots/:id",
    handler: async (c) => {
      const body = z.object({ status: z.enum(["queued", "preparing", "ready", "done", "cancelled"]) }).parse(c.body);
      const t = authorize(c, "orders.update_status", { entityType: "kot", entityId: c.params.id });
      return updateKotStatus(c.db, t.restaurantId, t.outletId, c.params.id, body.status, t.userId);
    },
  },
  {
    method: "POST",
    path: "/kots/:id/reprint",
    handler: async (c) => {
      const t = authorize(c, "kitchen.kds", { entityType: "kot", entityId: c.params.id, reason: "KOT reprint" });
      const kot = c.db.prepare(`SELECT * FROM kots WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`).get(c.params.id, t.restaurantId, t.outletId) as
        | { id: string; order_id: string; kot_number: string; station_id: string | null }
        | undefined;
      if (!kot) throw notFound("KOT not found");
      const lines = c.db.prepare(`SELECT * FROM kot_lines WHERE kot_id = ?`).all(kot.id) as { item_name: string; qty: number; notes: string | null }[];
      const order = c.db.prepare(`SELECT order_number, channel FROM orders WHERE id = ?`).get(kot.order_id) as { order_number: string; channel: string };
      const id = newId();
      const printer = stationPrinter(c.db, t.restaurantId, t.outletId, kot.station_id);
      c.db
        .prepare(
          `INSERT INTO print_jobs (id, restaurant_id, outlet_id, kot_id, printer_name, printer_id, payload, status, is_duplicate, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 1, ?)`
        )
        .run(
          id,
          t.restaurantId,
          t.outletId,
          kot.id,
          printer?.name ?? "kitchen",
          printer?.id ?? null,
          JSON.stringify({
            type: "KOT",
            duplicate: true,
            kotNumber: kot.kot_number,
            orderNumber: order.order_number,
            printerId: printer?.id ?? null,
            printerName: printer?.name ?? "kitchen",
            lines,
          }),
          nowIso()
        );
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "print.kot_reprint",
        entityType: "kot",
        entityId: kot.id,
        after: { duplicate: true, kotNumber: kot.kot_number },
      });
      return c.db.prepare(`SELECT * FROM print_jobs WHERE id = ?`).get(id);
    },
  },
  {
    method: "GET",
    path: "/print-jobs",
    handler: async (c) => {
      const t = readTenant(c);
      return c.db
        .prepare(`SELECT * FROM print_jobs WHERE restaurant_id = ? AND outlet_id = ? ORDER BY created_at DESC LIMIT 100`)
        .all(t.restaurantId, t.outletId);
    },
  },
  {
    method: "PATCH",
    path: "/print-jobs/:id",
    handler: async (c) => {
      const t = authorize(c, "kitchen.kds", { entityType: "print_job", entityId: c.params.id });
      const body = z.object({ status: z.enum(["pending", "printed", "failed"]), error: z.string().max(300).optional() }).parse(c.body);
      const job = c.db.prepare(`SELECT * FROM print_jobs WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`).get(c.params.id, t.restaurantId, t.outletId) as
        | { id: string; attempts: number; status: string }
        | undefined;
      if (!job) throw notFound("Print job not found");
      c.db
        .prepare(`UPDATE print_jobs SET status = ?, attempts = ?, last_error = ?, printed_at = ? WHERE id = ?`)
        .run(body.status, job.attempts + 1, body.error ?? null, body.status === "printed" ? nowIso() : null, job.id);
      if (body.status === "failed") {
        notify(c.db, {
          restaurantId: t.restaurantId,
          outletId: t.outletId,
          type: "printer_failed",
          title: "Print job failed",
          body: body.error || "Printer did not respond. Retry from Print queue.",
        });
      }
      return c.db.prepare(`SELECT * FROM print_jobs WHERE id = ?`).get(job.id);
    },
  },
  {
    method: "POST",
    path: "/print-jobs/:id/retry",
    handler: async (c) => {
      const t = authorize(c, "kitchen.kds", { entityType: "print_job", entityId: c.params.id });
      const res = c.db
        .prepare(`UPDATE print_jobs SET status = 'pending', last_error = NULL WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND status IN ('failed','pending')`)
        .run(c.params.id, t.restaurantId, t.outletId);
      if (res.changes === 0) throw notFound("Print job not found or already printed");
      return c.db.prepare(`SELECT * FROM print_jobs WHERE id = ?`).get(c.params.id);
    },
  },
  {
    method: "GET",
    path: "/kitchen/links",
    handler: async (c) => {
      const t = readTenant(c);
      const links = c.db
        .prepare(
          `SELECT kl.*, s.name AS station_name FROM kitchen_links kl LEFT JOIN stations s ON s.id = kl.station_id
           WHERE kl.restaurant_id = ? AND kl.outlet_id = ? AND kl.active = 1 ORDER BY kl.created_at DESC`
        )
        .all(t.restaurantId, t.outletId) as { token: string }[];
      const proto = c.req.headers.get("x-forwarded-proto") || "http";
      const host = c.req.headers.get("host") || c.url.host;
      return links.map((l) => ({ ...l, url: `${proto}://${host}/kds/${l.token}` }));
    },
  },
  {
    method: "POST",
    path: "/kitchen/links",
    handler: async (c) => {
      const t = authorize(c, "kitchen.kds");
      const body = z.object({ stationId: z.string().nullable().optional() }).parse(c.body ?? {});
      if (body.stationId) {
        const st = c.db.prepare(`SELECT id FROM stations WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`).get(body.stationId, t.restaurantId, t.outletId);
        if (!st) throw badRequest("Invalid station");
      }
      const id = newId();
      const token = randomToken(16);
      c.db
        .prepare(`INSERT INTO kitchen_links (id, restaurant_id, outlet_id, station_id, token, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)`)
        .run(id, t.restaurantId, t.outletId, body.stationId ?? null, token, nowIso());
      const proto = c.req.headers.get("x-forwarded-proto") || "http";
      const host = c.req.headers.get("host") || c.url.host;
      return { ...(c.db.prepare(`SELECT * FROM kitchen_links WHERE id = ?`).get(id) as object), url: `${proto}://${host}/kds/${token}` };
    },
  },
  {
    method: "DELETE",
    path: "/kitchen/links/:id",
    handler: async (c) => {
      const t = authorize(c, "kitchen.kds");
      const res = c.db.prepare(`UPDATE kitchen_links SET active = 0 WHERE id = ? AND restaurant_id = ?`).run(c.params.id, t.restaurantId);
      if (res.changes === 0) throw notFound("Link not found");
      return { ok: true };
    },
  },
  {
    method: "GET",
    path: "/kds/link/:token",
    auth: "public",
    handler: async (c) => {
      const link = c.db.prepare(`SELECT * FROM kitchen_links WHERE token = ? AND active = 1`).get(c.params.token) as
        | { id: string; restaurant_id: string; outlet_id: string; station_id: string | null }
        | undefined;
      if (!link) throw notFound("Kitchen link is invalid or disabled");
      const kots = c.db
        .prepare(
          `SELECT k.*, o.order_number, o.channel, o.token_number, t.name AS table_name, s.name AS station_name
           FROM kots k JOIN orders o ON o.id = k.order_id LEFT JOIN dining_tables t ON t.id = o.table_id LEFT JOIN stations s ON s.id = k.station_id
           WHERE k.restaurant_id = ? AND k.outlet_id = ? AND k.status IN ('queued','preparing','ready') AND (? = '' OR k.station_id = ?)
           ORDER BY k.created_at ASC`
        )
        .all(link.restaurant_id, link.outlet_id, link.station_id || "", link.station_id || "") as { id: string }[];
      const lines = c.db.prepare(`SELECT * FROM kot_lines WHERE restaurant_id = ?`).all(link.restaurant_id) as { kot_id: string }[];
      const restaurant = c.db.prepare(`SELECT name FROM restaurants WHERE id = ?`).get(link.restaurant_id);
      return { stationId: link.station_id, restaurant, kots: kots.map((k) => ({ ...k, lines: lines.filter((l) => l.kot_id === k.id) })) };
    },
  },
  {
    method: "PATCH",
    path: "/kds/link/:token/kots/:kotId",
    auth: "public",
    handler: async (c) => {
      const link = c.db.prepare(`SELECT * FROM kitchen_links WHERE token = ? AND active = 1`).get(c.params.token) as
        | { restaurant_id: string; outlet_id: string }
        | undefined;
      if (!link) throw notFound("Kitchen link is invalid or disabled");
      const body = z.object({ status: z.enum(["queued", "preparing", "ready", "done"]) }).parse(c.body);
      return updateKotStatus(c.db, link.restaurant_id, link.outlet_id, c.params.kotId, body.status, null);
    },
  },
  {
    method: "GET",
    path: "/delivery-zones",
    handler: async (c) => {
      const t = readTenant(c);
      return c.db.prepare(`SELECT * FROM delivery_zones WHERE restaurant_id = ? AND outlet_id = ? ORDER BY name`).all(t.restaurantId, t.outletId);
    },
  },
  {
    method: "POST",
    path: "/delivery-zones",
    handler: async (c) => {
      const t = authorize(c, "delivery.manage");
      const body = z
        .object({
          name: z.string().min(1).max(80),
          pincodes: z.string().max(500).optional().default(""),
          radiusKm: z.number().min(0.5).max(100).optional().default(5),
          feePaise: z.number().int().min(0).max(100_000).optional().default(0),
          freeDeliveryAbovePaise: z.number().int().min(0).nullable().optional(),
          minOrderPaise: z.number().int().min(0).optional().default(0),
          active: z.boolean().optional().default(true),
        })
        .parse(c.body);
      const id = newId();
      c.db
        .prepare(
          `INSERT INTO delivery_zones (id, restaurant_id, outlet_id, name, pincodes, radius_km, fee_paise, free_delivery_above_paise, min_order_paise, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, t.restaurantId, t.outletId, body.name.trim(), body.pincodes, body.radiusKm, body.feePaise, body.freeDeliveryAbovePaise ?? null, body.minOrderPaise, body.active ? 1 : 0);
      return c.db.prepare(`SELECT * FROM delivery_zones WHERE id = ?`).get(id);
    },
  },
  {
    method: "PATCH",
    path: "/delivery-zones/:id",
    handler: async (c) => {
      const t = authorize(c, "delivery.manage");
      const zone = c.db.prepare(`SELECT * FROM delivery_zones WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`).get(c.params.id, t.restaurantId, t.outletId) as
        | Record<string, unknown>
        | undefined;
      if (!zone) throw notFound("Zone not found");
      const body = z
        .object({
          name: z.string().min(1).max(80).optional(),
          pincodes: z.string().max(500).optional(),
          radiusKm: z.number().min(0.5).max(100).optional(),
          feePaise: z.number().int().min(0).max(100_000).optional(),
          freeDeliveryAbovePaise: z.number().int().min(0).nullable().optional(),
          minOrderPaise: z.number().int().min(0).optional(),
          active: z.boolean().optional(),
        })
        .parse(c.body);
      c.db
        .prepare(
          `UPDATE delivery_zones SET name = ?, pincodes = ?, radius_km = ?, fee_paise = ?, free_delivery_above_paise = ?, min_order_paise = ?, active = ? WHERE id = ? AND restaurant_id = ?`
        )
        .run(
          body.name?.trim() ?? zone.name,
          body.pincodes ?? zone.pincodes,
          body.radiusKm ?? zone.radius_km,
          body.feePaise ?? zone.fee_paise,
          body.freeDeliveryAbovePaise !== undefined ? body.freeDeliveryAbovePaise : zone.free_delivery_above_paise,
          body.minOrderPaise ?? zone.min_order_paise,
          body.active !== undefined ? (body.active ? 1 : 0) : zone.active,
          c.params.id,
          t.restaurantId
        );
      return c.db.prepare(`SELECT * FROM delivery_zones WHERE id = ?`).get(c.params.id);
    },
  },
  {
    method: "DELETE",
    path: "/delivery-zones/:id",
    handler: async (c) => {
      const t = authorize(c, "delivery.manage");
      const res = c.db.prepare(`DELETE FROM delivery_zones WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`).run(c.params.id, t.restaurantId, t.outletId);
      if (res.changes === 0) throw notFound("Zone not found");
      return { ok: true };
    },
  },
  {
    method: "GET",
    path: "/couriers",
    handler: async (c) => {
      const t = readTenant(c);
      return c.db.prepare(`SELECT * FROM couriers WHERE restaurant_id = ? AND outlet_id = ? ORDER BY name`).all(t.restaurantId, t.outletId);
    },
  },
  {
    method: "POST",
    path: "/couriers",
    handler: async (c) => {
      const t = authorize(c, "delivery.manage");
      const body = z.object({ name: z.string().min(1).max(80), phone: z.string().max(15).optional().default("") }).parse(c.body);
      const id = newId();
      c.db.prepare(`INSERT INTO couriers (id, restaurant_id, outlet_id, name, phone, active) VALUES (?, ?, ?, ?, ?, 1)`).run(id, t.restaurantId, t.outletId, body.name.trim(), body.phone);
      return c.db.prepare(`SELECT * FROM couriers WHERE id = ?`).get(id);
    },
  },
  {
    method: "PATCH",
    path: "/couriers/:id",
    handler: async (c) => {
      const t = authorize(c, "delivery.manage");
      const body = z.object({ name: z.string().min(1).max(80).optional(), phone: z.string().max(15).optional(), active: z.boolean().optional() }).parse(c.body);
      const courier = c.db.prepare(`SELECT * FROM couriers WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`).get(c.params.id, t.restaurantId, t.outletId) as
        | { id: string; name: string; phone: string; active: number }
        | undefined;
      if (!courier) throw notFound("Courier not found");
      c.db
        .prepare(`UPDATE couriers SET name = ?, phone = ?, active = ? WHERE id = ?`)
        .run(body.name?.trim() ?? courier.name, body.phone ?? courier.phone, body.active != null ? (body.active ? 1 : 0) : courier.active, courier.id);
      return c.db.prepare(`SELECT * FROM couriers WHERE id = ?`).get(courier.id);
    },
  },
  {
    method: "GET",
    path: "/deliveries",
    handler: async (c) => {
      const t = readTenant(c);
      return c.db
        .prepare(
          `SELECT d.*, o.order_number, o.customer_name, o.customer_phone, o.delivery_address, o.total_paise, c.name AS courier_name, c.phone AS courier_phone
           FROM deliveries d JOIN orders o ON o.id = d.order_id LEFT JOIN couriers c ON c.id = d.courier_id
           WHERE d.restaurant_id = ? AND d.outlet_id = ? ORDER BY d.assigned_at DESC LIMIT 100`
        )
        .all(t.restaurantId, t.outletId);
    },
  },
  {
    method: "POST",
    path: "/deliveries",
    handler: async (c) => {
      const t = authorize(c, "delivery.manage");
      const body = z.object({ orderId: z.string(), courierId: z.string().nullable().optional(), notes: z.string().max(300).optional() }).parse(c.body);
      const order = c.db.prepare(`SELECT * FROM orders WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND channel = 'delivery'`).get(body.orderId, t.restaurantId, t.outletId) as
        | { id: string; status: string }
        | undefined;
      if (!order) throw notFound("Delivery order not found");
      if (["cancelled", "rejected"].includes(order.status)) throw conflict("Order is cancelled");
      const existing = c.db.prepare(`SELECT id FROM deliveries WHERE order_id = ? AND status NOT IN ('delivered','failed')`).get(order.id);
      if (existing) throw conflict("A courier is already assigned to this order");
      const id = newId();
      c.db
        .prepare(`INSERT INTO deliveries (id, restaurant_id, outlet_id, order_id, courier_id, status, assigned_at, notes) VALUES (?, ?, ?, ?, ?, 'assigned', ?, ?)`)
        .run(id, t.restaurantId, t.outletId, order.id, body.courierId ?? null, nowIso(), body.notes ?? null);
      return c.db.prepare(`SELECT * FROM deliveries WHERE id = ?`).get(id);
    },
  },
  {
    method: "PATCH",
    path: "/deliveries/:id",
    handler: async (c) => {
      const t = authorize(c, "delivery.manage");
      const body = z.object({ status: z.enum(["assigned", "picked_up", "out_for_delivery", "delivered", "failed"]), proofUrl: z.string().max(500).nullable().optional(), notes: z.string().max(300).optional() }).parse(c.body);
      const d = c.db.prepare(`SELECT * FROM deliveries WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`).get(c.params.id, t.restaurantId, t.outletId) as
        | { id: string; order_id: string }
        | undefined;
      if (!d) throw notFound("Delivery not found");
      const ts = nowIso();
      c.db
        .prepare(
          `UPDATE deliveries SET status = ?, picked_up_at = CASE WHEN ? = 'picked_up' THEN COALESCE(picked_up_at, ?) ELSE picked_up_at END,
             delivered_at = CASE WHEN ? = 'delivered' THEN ? ELSE delivered_at END, proof_url = COALESCE(?, proof_url), notes = COALESCE(?, notes) WHERE id = ?`
        )
        .run(body.status, body.status, ts, body.status, ts, body.proofUrl ?? null, body.notes ?? null, d.id);
      if (body.status === "delivered") {
        const order = c.db.prepare(`SELECT * FROM orders WHERE id = ?`).get(d.order_id) as { id: string; status: string };
        if (!["completed", "cancelled", "rejected"].includes(order.status)) {
          try {
            setOrderStatus(c.db, t.restaurantId, t.outletId, order.id, "completed", { userId: t.userId, role: t.role });
          } catch {
            // order may be at a stage that needs manual completion
          }
        }
      }
      return c.db.prepare(`SELECT * FROM deliveries WHERE id = ?`).get(d.id);
    },
  },
  {
    method: "POST",
    path: "/deliveries/:id/proof",
    handler: async (c) => {
      const t = authorize(c, "delivery.manage");
      const body = z
        .object({
          kind: z.enum(["photo", "signature", "otp", "note"]),
          fileUrl: z.string().max(500).nullable().optional(),
          note: z.string().max(500).nullable().optional(),
          receivedBy: z.string().max(120).nullable().optional(),
        })
        .parse(c.body);
      if (body.kind !== "note" && !body.fileUrl && !body.note) throw badRequest("Proof needs a file URL or note");
      if (body.fileUrl) {
        const match = /^\/api\/v1\/files\/([^/?#]+)\?sig=([^&#]+)$/.exec(body.fileUrl);
        if (!match) throw badRequest("Proof file must be an uploaded restaurant file");
        const name = decodeURIComponent(match[1]);
        const fileRow = c.db.prepare(`SELECT name, restaurant_id FROM files WHERE name = ?`).get(name) as { name: string; restaurant_id: string } | undefined;
        if (!fileRow || fileRow.restaurant_id !== t.restaurantId) throw badRequest("Proof file must be an uploaded restaurant file");
        const sig = decodeURIComponent(match[2]);
        const expected = hmac(`file:${fileRow.name}`);
        const a = Buffer.from(sig);
        const b = Buffer.from(expected);
        if (a.length !== b.length || !nodeCrypto.timingSafeEqual(a, b)) throw badRequest("Proof file signature is invalid");
      }
      return tx(c.db, () => {
        const d = c.db
          .prepare(`SELECT * FROM deliveries WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
          .get(c.params.id, t.restaurantId, t.outletId) as { id: string; order_id: string; status: string } | undefined;
        if (!d) throw notFound("Delivery not found");
        const id = newId();
        const ts = nowIso();
        c.db
          .prepare(
            `INSERT INTO delivery_proofs (id, restaurant_id, outlet_id, delivery_id, order_id, kind, file_url, note, received_by, captured_by, captured_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(id, t.restaurantId, t.outletId, d.id, d.order_id, body.kind, body.fileUrl ?? null, body.note ?? null, body.receivedBy ?? null, t.userId, ts, ts, ts);
        if (d.status !== "delivered") {
          c.db
            .prepare(`UPDATE deliveries SET status = 'delivered', delivered_at = COALESCE(delivered_at, ?) WHERE id = ?`)
            .run(ts, d.id);
          const order = c.db.prepare(`SELECT id, status FROM orders WHERE id = ?`).get(d.order_id) as { id: string; status: string };
          if (!["completed", "cancelled", "rejected"].includes(order.status)) {
            try {
              setOrderStatus(c.db, t.restaurantId, t.outletId, order.id, "completed", { userId: t.userId, role: t.role });
            } catch {
              // order may need manual completion
            }
          }
        }
        writeAudit(c.db, {
          restaurantId: t.restaurantId,
          outletId: t.outletId,
          actorUserId: t.userId,
          actorRole: t.role,
          action: "delivery.proof_captured",
          entityType: "delivery",
          entityId: d.id,
          after: { kind: body.kind, fileUrl: body.fileUrl ?? null },
        });
        return c.db.prepare(`SELECT * FROM delivery_proofs WHERE id = ?`).get(id);
      });
    },
  },
];
