import { z } from "zod";
import QRCode from "qrcode";
import { newId, nowIso, tx } from "@/lib/db";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { authorize, readTenant } from "../guards";
import type { Route } from "../router";
import { randomToken } from "@/lib/crypto";

export const tableRoutes: Route[] = [
  {
    method: "GET",
    path: "/tables",
    handler: async (c) => {
      const t = readTenant(c);
      const areas = c.db.prepare(`SELECT * FROM areas WHERE restaurant_id = ? AND outlet_id = ? ORDER BY sort_order, name`).all(t.restaurantId, t.outletId);
      const tables = c.db
        .prepare(`SELECT * FROM dining_tables WHERE restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL ORDER BY name ASC`)
        .all(t.restaurantId, t.outletId) as { id: string }[];
      const sessions = c.db
        .prepare(`SELECT * FROM table_sessions WHERE restaurant_id = ? AND outlet_id = ? AND status IN ('open','billed') ORDER BY opened_at DESC`)
        .all(t.restaurantId, t.outletId) as { id: string; table_id: string }[];
      const result = tables.map((tb) => {
        const session = sessions.find((s) => s.table_id === tb.id) ?? null;
        let sessionInfo: Record<string, unknown> | null = null;
        if (session) {
          const orders = c.db
            .prepare(`SELECT id, order_number, status, total_paise FROM orders WHERE table_session_id = ? AND restaurant_id = ? AND status NOT IN ('cancelled','rejected')`)
            .all(session.id, t.restaurantId) as { total_paise: number; status: string }[];
          const bills = c.db
            .prepare(`SELECT id, bill_number, status, total_paise FROM bills WHERE table_session_id = ? AND restaurant_id = ? AND status NOT IN ('void','split')`)
            .all(session.id, t.restaurantId);
          sessionInfo = {
            ...session,
            orders,
            bills,
            total_paise: orders.reduce((a, o) => a + o.total_paise, 0),
          };
        }
        return { ...tb, session: sessionInfo };
      });
      const assistance = c.db
        .prepare(
          `SELECT a.*, t.name AS table_name FROM assistance_requests a LEFT JOIN dining_tables t ON t.id = a.table_id
           WHERE a.restaurant_id = ? AND a.outlet_id = ? AND a.status = 'open' ORDER BY a.created_at DESC`
        )
        .all(t.restaurantId, t.outletId);
      return { areas, tables: result, assistance };
    },
  },
  {
    method: "POST",
    path: "/areas",
    handler: async (c) => {
      const t = authorize(c, "tables.manage");
      const body = z.object({ name: z.string().min(1).max(60), sortOrder: z.number().int().optional() }).parse(c.body);
      const id = newId();
      c.db.prepare(`INSERT INTO areas (id, restaurant_id, outlet_id, name, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
        id,
        t.restaurantId,
        t.outletId,
        body.name.trim(),
        body.sortOrder ?? 0,
        nowIso()
      );
      return c.db.prepare(`SELECT * FROM areas WHERE id = ?`).get(id);
    },
  },
  {
    method: "PATCH",
    path: "/areas/:id",
    handler: async (c) => {
      const t = authorize(c, "tables.manage");
      const body = z.object({ name: z.string().min(1).max(60).optional(), sortOrder: z.number().int().optional() }).parse(c.body);
      const area = c.db.prepare(`SELECT * FROM areas WHERE id = ? AND restaurant_id = ?`).get(c.params.id, t.restaurantId) as
        | { id: string; name: string; sort_order: number }
        | undefined;
      if (!area) throw notFound("Area not found");
      c.db.prepare(`UPDATE areas SET name = ?, sort_order = ? WHERE id = ? AND restaurant_id = ?`).run(body.name?.trim() ?? area.name, body.sortOrder ?? area.sort_order, area.id, t.restaurantId);
      return c.db.prepare(`SELECT * FROM areas WHERE id = ?`).get(area.id);
    },
  },
  {
    method: "DELETE",
    path: "/areas/:id",
    handler: async (c) => {
      const t = authorize(c, "tables.manage");
      const res = c.db.prepare(`DELETE FROM areas WHERE id = ? AND restaurant_id = ?`).run(c.params.id, t.restaurantId);
      if (res.changes === 0) throw notFound("Area not found");
      c.db.prepare(`UPDATE dining_tables SET area_id = NULL WHERE area_id = ? AND restaurant_id = ?`).run(c.params.id, t.restaurantId);
      return { ok: true };
    },
  },
  {
    method: "POST",
    path: "/tables",
    handler: async (c) => {
      const t = authorize(c, "tables.manage");
      const body = z.object({ name: z.string().min(1).max(40), capacity: z.number().int().min(1).max(50).optional().default(4), areaId: z.string().nullable().optional() }).parse(c.body);
      const dup = c.db.prepare(`SELECT id FROM dining_tables WHERE restaurant_id = ? AND outlet_id = ? AND name = ? AND deleted_at IS NULL`).get(t.restaurantId, t.outletId, body.name.trim());
      if (dup) throw conflict("A table with that name already exists");
      const id = newId();
      const ts = nowIso();
      c.db
        .prepare(`INSERT INTO dining_tables (id, restaurant_id, outlet_id, area_id, name, capacity, status, qr_token, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'free', ?, ?, ?)`)
        .run(id, t.restaurantId, t.outletId, body.areaId ?? null, body.name.trim(), body.capacity, randomToken(12), ts, ts);
      return c.db.prepare(`SELECT * FROM dining_tables WHERE id = ?`).get(id);
    },
  },
  {
    method: "PATCH",
    path: "/tables/:id",
    handler: async (c) => {
      const t = authorize(c, "tables.manage");
      const body = z.object({ name: z.string().min(1).max(40).optional(), capacity: z.number().int().min(1).max(50).optional(), areaId: z.string().nullable().optional(), status: z.enum(["free", "occupied", "reserved", "inactive"]).optional() }).parse(c.body);
      const table = c.db.prepare(`SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL`).get(c.params.id, t.restaurantId, t.outletId) as
        | { id: string; name: string; capacity: number; area_id: string | null; status: string }
        | undefined;
      if (!table) throw notFound("Table not found");
      c.db
        .prepare(`UPDATE dining_tables SET name = ?, capacity = ?, area_id = ?, status = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`)
        .run(body.name?.trim() ?? table.name, body.capacity ?? table.capacity, body.areaId !== undefined ? body.areaId : table.area_id, body.status ?? table.status, nowIso(), table.id, t.restaurantId);
      return c.db.prepare(`SELECT * FROM dining_tables WHERE id = ?`).get(table.id);
    },
  },
  {
    method: "DELETE",
    path: "/tables/:id",
    handler: async (c) => {
      const t = authorize(c, "tables.manage");
      const open = c.db.prepare(`SELECT id FROM table_sessions WHERE table_id = ? AND restaurant_id = ? AND status IN ('open','billed')`).get(c.params.id, t.restaurantId);
      if (open) throw conflict("Close the table session before removing the table");
      const res = c.db.prepare(`UPDATE dining_tables SET deleted_at = ?, updated_at = ? WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL`).run(nowIso(), nowIso(), c.params.id, t.restaurantId, t.outletId);
      if (res.changes === 0) throw notFound("Table not found");
      return { ok: true };
    },
  },
  {
    method: "GET",
    path: "/tables/:id/qr",
    handler: async (c) => {
      const t = readTenant(c);
      const table = c.db
        .prepare(`SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL`)
        .get(c.params.id, t.restaurantId, t.outletId) as { id: string; name: string; qr_token: string } | undefined;
      if (!table) throw notFound("Table not found");
      const proto = c.req.headers.get("x-forwarded-proto") || (c.url.protocol.replace(":", "") || "http");
      const host = c.req.headers.get("host") || c.url.host;
      const url = `${proto}://${host}/r/${t.restaurant.slug}?table=${table.qr_token}`;
      const dataUrl = await QRCode.toDataURL(url, { width: 420, margin: 1, color: { dark: "#141210", light: "#FAF6F0" } });
      return { url, dataUrl, table: table.name, token: table.qr_token };
    },
  },
  {
    method: "POST",
    path: "/tables/:id/open",
    handler: async (c) => {
      const t = authorize(c, "tables.manage");
      const body = z.object({ guestCount: z.number().int().min(1).max(100).optional().default(2) }).parse(c.body ?? {});
      const table = c.db.prepare(`SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL`).get(c.params.id, t.restaurantId, t.outletId);
      if (!table) throw notFound("Table not found");
      const existing = c.db.prepare(`SELECT * FROM table_sessions WHERE table_id = ? AND restaurant_id = ? AND status = 'open'`).get(c.params.id, t.restaurantId);
      if (existing) return existing;
      const id = newId();
      c.db.prepare(`INSERT INTO table_sessions (id, restaurant_id, outlet_id, table_id, status, guest_count, opened_at, opened_by) VALUES (?, ?, ?, ?, 'open', ?, ?, ?)`).run(
        id,
        t.restaurantId,
        t.outletId,
        c.params.id,
        body.guestCount,
        nowIso(),
        t.userId
      );
      c.db.prepare(`UPDATE dining_tables SET status = 'occupied', updated_at = ? WHERE id = ?`).run(nowIso(), c.params.id);
      return c.db.prepare(`SELECT * FROM table_sessions WHERE id = ?`).get(id);
    },
  },
  {
    method: "POST",
    path: "/tables/sessions/:id/close",
    handler: async (c) => {
      const t = authorize(c, "tables.manage");
      return tx(c.db, () => {
        const session = c.db
          .prepare(`SELECT * FROM table_sessions WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
          .get(c.params.id, t.restaurantId, t.outletId) as { id: string; table_id: string; status: string } | undefined;
        if (!session) throw notFound("Table session not found");
        if (session.status === "closed") return { ok: true };
        const unpaid = c.db
          .prepare(`SELECT COUNT(*) AS c FROM bills WHERE table_session_id = ? AND restaurant_id = ? AND status = 'unpaid'`)
          .get(session.id, t.restaurantId) as { c: number };
        if (unpaid.c > 0) throw conflict("Settle unpaid bills before closing the table");
        const openOrders = c.db
          .prepare(`SELECT id FROM orders WHERE table_session_id = ? AND restaurant_id = ? AND status NOT IN ('completed','cancelled','rejected')`)
          .all(session.id, t.restaurantId) as { id: string }[];
        for (const o of openOrders) {
          c.db.prepare(`UPDATE orders SET status = 'completed', completed_at = COALESCE(completed_at, ?), updated_at = ? WHERE id = ?`).run(nowIso(), nowIso(), o.id);
        }
        c.db.prepare(`UPDATE table_sessions SET status = 'closed', closed_at = ? WHERE id = ?`).run(nowIso(), session.id);
        c.db.prepare(`UPDATE dining_tables SET status = 'free', updated_at = ? WHERE id = ?`).run(nowIso(), session.table_id);
        writeAudit(c.db, {
          restaurantId: t.restaurantId,
          outletId: t.outletId,
          actorUserId: t.userId,
          action: "table.session_closed",
          entityType: "table_session",
          entityId: session.id,
        });
        return { ok: true };
      });
    },
  },
  {
    method: "GET",
    path: "/tables/sessions/:id",
    handler: async (c) => {
      const t = readTenant(c);
      const session = c.db.prepare(`SELECT * FROM table_sessions WHERE id = ? AND restaurant_id = ?`).get(c.params.id, t.restaurantId);
      if (!session) throw notFound("Table session not found");
      const orders = c.db
        .prepare(`SELECT * FROM orders WHERE table_session_id = ? AND restaurant_id = ? ORDER BY placed_at ASC`)
        .all(c.params.id, t.restaurantId) as { id: string }[];
      const detailed = orders.map((o) => ({
        ...o,
        lines: c.db.prepare(`SELECT * FROM order_lines WHERE order_id = ?`).all(o.id),
      }));
      const bills = c.db.prepare(`SELECT * FROM bills WHERE table_session_id = ? AND restaurant_id = ? ORDER BY created_at ASC`).all(c.params.id, t.restaurantId);
      return { ...(session as object), orders: detailed, bills };
    },
  },
  {
    method: "GET",
    path: "/assistance",
    handler: async (c) => {
      const t = readTenant(c);
      return c.db
        .prepare(
          `SELECT a.*, t.name AS table_name FROM assistance_requests a LEFT JOIN dining_tables t ON t.id = a.table_id
           WHERE a.restaurant_id = ? AND a.outlet_id = ? AND (? = '' OR a.status = ?) ORDER BY a.created_at DESC LIMIT 50`
        )
        .all(t.restaurantId, t.outletId, c.query.get("status") || "", c.query.get("status") || "");
    },
  },
  {
    method: "PATCH",
    path: "/assistance/:id/resolve",
    handler: async (c) => {
      const t = authorize(c, "tables.manage");
      const res = c.db
        .prepare(`UPDATE assistance_requests SET status = 'resolved', resolved_at = ? WHERE id = ? AND restaurant_id = ?`)
        .run(nowIso(), c.params.id, t.restaurantId);
      if (res.changes === 0) throw notFound("Request not found");
      return { ok: true };
    },
  },
];
