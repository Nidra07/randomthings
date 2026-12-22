import { z } from "zod";
import QRCode from "qrcode";
import { newId, nowIso } from "@/lib/db";
import { badRequest, forbidden, notFound } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { verifyHmacSignature } from "@/lib/webhook";
import { sha256 } from "@/lib/crypto";
import { getNumberSetting } from "@/lib/settings";
import { authorize, authorizeManagerPin, readTenant, getManagerPin } from "../guards";
import type { Route } from "../router";
import { pagination } from "../api";
import {
  createBill,
  getBillDetail,
  recordPaymentForBill,
  createUpiIntent,
  confirmPendingPayment,
  refundBill,
  voidBill,
  splitBill,
  openCashSession,
  closeCashSession,
  cashSessionSummary,
} from "../services/billing";

export const billingRoutes: Route[] = [
  {
    method: "GET",
    path: "/bills",
    handler: async (c) => {
      const t = readTenant(c);
      const { limit, offset } = pagination(c.query, 50, 200);
      const filters = ["b.restaurant_id = ?", "b.outlet_id = ?"];
      const params: (string | number)[] = [t.restaurantId, t.outletId];
      const status = c.query.get("status");
      if (status && status !== "all") {
        filters.push("b.status = ?");
        params.push(status);
      }
      if (c.query.get("date") && /^\d{4}-\d{2}-\d{2}$/.test(c.query.get("date")!)) {
        filters.push("b.issued_at >= ? AND b.issued_at < ?");
        const start = new Date(`${c.query.get("date")}T00:00:00.000Z`);
        const end = new Date(start);
        end.setUTCDate(end.getUTCDate() + 1);
        params.push(start.toISOString(), end.toISOString());
      }
      const q = (c.query.get("q") || "").trim();
      if (q) {
        filters.push("(b.bill_number LIKE ? OR b.customer_name LIKE ? OR b.customer_phone LIKE ?)");
        params.push(`%${q}%`, `%${q}%`, `%${q}%`);
      }
      const rows = c.db
        .prepare(
          `SELECT b.id, b.bill_number, b.status, b.total_paise, b.paid_paise, b.customer_name, b.customer_phone, b.issued_at,
                  b.order_id, b.table_session_id, b.payment_method
           FROM (SELECT b.*, (SELECT method FROM payments p WHERE p.bill_id = b.id AND p.status = 'success' ORDER BY created_at DESC LIMIT 1) AS payment_method FROM bills b) b
           WHERE ${filters.join(" AND ")} ORDER BY b.issued_at DESC LIMIT ? OFFSET ?`
        )
        .all(...params, limit, offset);
      const total = c.db.prepare(`SELECT COUNT(*) AS c FROM bills b WHERE ${filters.join(" AND ")}`).get(...params) as { c: number };
      return { bills: rows, total: total.c };
    },
  },
  {
    method: "POST",
    path: "/bills",
    handler: async (c) => {
      const body = z
        .object({
          orderId: z.string().nullable().optional(),
          tableSessionId: z.string().nullable().optional(),
          lines: z
            .array(
              z.object({
                itemId: z.string().nullable().optional(),
                name: z.string().max(120).optional(),
                pricePaise: z.number().int().min(0).optional(),
                qty: z.number().int().min(1).max(999),
                variantId: z.string().nullable().optional(),
                modifiers: z.array(z.object({ name: z.string(), pricePaise: z.number().int().optional() })).optional(),
                taxRateBps: z.number().int().min(0).max(2800).optional(),
              })
            )
            .optional(),
          discountPaise: z.number().int().min(0).optional(),
          customerName: z.string().max(100).optional(),
          customerPhone: z.string().max(15).optional(),
          customerGstin: z
            .string()
            .trim()
            .toUpperCase()
            .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/, "Invalid GSTIN format")
            .nullable()
            .optional(),
          customerAddress: z.string().max(500).nullable().optional(),
          placeOfSupply: z
            .string()
            .trim()
            .toUpperCase()
            .regex(/^([0-9]{2}|[A-Z]{2})$/, "Invalid place of supply code")
            .nullable()
            .optional(),
          notes: z.string().max(500).nullable().optional(),
          discountReason: z.string().max(300).nullable().optional(),
          idempotencyKey: z.string().max(80).nullable().optional(),
          interState: z.boolean().optional(),
        })
        .parse(c.body);
      const hasDiscount = (body.discountPaise ?? 0) > 0;
      const t = hasDiscount
        ? authorize(c, "orders.discount", { entityType: "bill", reason: body.discountReason || "Bill discount" })
        : authorize(c, "billing.bill");
      if (hasDiscount) {
        const pct = body.discountPaise!;
        const maxPaise = getNumberSetting(c.db, t.restaurantId, t.outletId, "orders.max_discount_percent", 50) * 100;
        if (subtotalOf(c.db, t.restaurantId, body) > 0) {
          const subtotal = subtotalOf(c.db, t.restaurantId, body);
          if ((pct * 10000) / subtotal > maxPaise && t.role !== "owner") {
            authorizeManagerPin(c, "Discount above configured limit requires manager approval");
          }
        }
      }
      return createBill(c.db, t.restaurantId, t.outletId, {
        ...body,
        lines: body.lines?.map((l) => ({
          ...l,
          modifiers: l.modifiers?.map((m) => ({ name: m.name, pricePaise: m.pricePaise ?? 0 })),
        })),
        createdBy: t.userId,
        idempotencyKey: body.idempotencyKey || c.req.headers.get("idempotency-key") || null,
      });
    },
  },
  {
    method: "GET",
    path: "/bills/:id",
    handler: async (c) => {
      const t = readTenant(c);
      return getBillDetail(c.db, t.restaurantId, c.params.id);
    },
  },
  {
    method: "POST",
    path: "/bills/:id/payments",
    handler: async (c) => {
      const t = authorize(c, "billing.settle", { entityType: "bill", entityId: c.params.id });
      const body = z
        .object({
          method: z.enum(["cash", "upi", "card", "online", "wallet"]),
          amountPaise: z.number().int().positive(),
          gateway: z.string().max(40).nullable().optional(),
          gatewayRef: z.string().max(120).nullable().optional(),
          idempotencyKey: z.string().max(80).nullable().optional(),
        })
        .parse(c.body);
      return recordPaymentForBill(c.db, t.restaurantId, t.outletId, c.params.id, {
        ...body,
        idempotencyKey: body.idempotencyKey || c.req.headers.get("idempotency-key") || null,
        receivedBy: t.userId,
        role: t.role,
      });
    },
  },
  {
    method: "POST",
    path: "/bills/:id/upi-intent",
    handler: async (c) => {
      const t = authorize(c, "billing.settle", { entityType: "bill", entityId: c.params.id });
      const intent = createUpiIntent(c.db, t.restaurantId, t.outletId, c.params.id, t.userId);
      const qrDataUrl = await QRCode.toDataURL(intent.upiUri, { width: 380, margin: 1, color: { dark: "#141210", light: "#FAF6F0" } });
      return { ...intent, qrDataUrl };
    },
  },
  {
    method: "POST",
    path: "/payments/:id/confirm",
    handler: async (c) => {
      const t = authorize(c, "billing.settle", { entityType: "payment", entityId: c.params.id });
      const body = z.object({ gatewayRef: z.string().max(120).nullable().optional() }).parse(c.body ?? {});
      return confirmPendingPayment(c.db, t.restaurantId, t.outletId, c.params.id, { gatewayRef: body.gatewayRef, userId: t.userId });
    },
  },
  {
    method: "POST",
    path: "/webhooks/payments/:gateway",
    auth: "public",
    raw: true,
    handler: async (c) => {
      const raw = c.rawBody ? Buffer.from(c.rawBody).toString("utf8") : "";
      const signature = c.req.headers.get("x-webhook-signature") || "";
      let payload: { paymentId?: string; status?: string; gatewayRef?: string; signature?: string; eventId?: string; event_id?: string; timestamp?: string | number };
      try {
        payload = JSON.parse(raw || "{}");
      } catch {
        throw badRequest("Invalid webhook payload");
      }
      const payment = c.db
        .prepare(`SELECT p.id, p.restaurant_id, p.outlet_id, p.status FROM payments p WHERE p.id = ?`)
        .get(payload.paymentId) as { id: string; restaurant_id: string; outlet_id: string; status: string } | undefined;
      if (!payment) throw notFound("Payment not found");
      const secret = getWebhookSecret(c.db, payment.restaurant_id);
      if (!secret) throw forbidden("Payment webhook is not configured for this restaurant");
      const sig = signature || payload.signature || "";
      if (!verifyHmacSignature(raw, sig, secret)) throw forbidden("Invalid webhook signature");
      const rawTs = c.req.headers.get("x-webhook-timestamp") ?? (payload.timestamp == null ? null : String(payload.timestamp));
      if (!rawTs) throw badRequest("Webhook timestamp required");
      const parsedTs = /^\d+$/.test(rawTs) ? Number(rawTs) : Date.parse(rawTs);
      const tsMs = parsedTs < 1e12 ? parsedTs * 1000 : parsedTs;
      if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60_000) throw forbidden("Webhook timestamp expired or invalid");
      const eventId = (payload.eventId || payload.event_id || sha256(raw)).slice(0, 160);
      const inserted = c.db
        .prepare(`INSERT OR IGNORE INTO webhook_events (id, restaurant_id, gateway, event_id, received_at) VALUES (?, ?, ?, ?, ?)`)
        .run(newId(), payment.restaurant_id, c.params.gateway, eventId, nowIso());
      if (inserted.changes === 0) return { ok: true, duplicate: true, status: payment.status };
      if (payload.status === "failed") {
        c.db.prepare(`UPDATE payments SET status = 'failed' WHERE id = ? AND status = 'pending'`).run(payment.id);
        return { ok: true, status: "failed" };
      }
      if (payload.status === "success") {
        confirmPendingPayment(c.db, payment.restaurant_id, payment.outlet_id, payment.id, { gatewayRef: payload.gatewayRef ?? null });
        return { ok: true, status: "success" };
      }
      throw badRequest("Unsupported webhook status");
    },
  },
  {
    method: "POST",
    path: "/bills/:id/refund",
    handler: async (c) => {
      const body = z.object({ amountPaise: z.number().int().positive(), reason: z.string().min(1).max(300), method: z.string().max(20).optional() }).parse(c.body);
      const t = authorize(c, "billing.refund", { entityType: "bill", entityId: c.params.id, reason: body.reason });
      return refundBill(c.db, t.restaurantId, t.outletId, c.params.id, {
        amountPaise: body.amountPaise,
        reason: body.reason,
        method: body.method,
        userId: t.userId,
        role: t.role,
      });
    },
  },
  {
    method: "POST",
    path: "/bills/:id/void",
    handler: async (c) => {
      const body = z.object({ reason: z.string().min(1).max(300) }).parse(c.body);
      const t = authorize(c, "billing.void", { entityType: "bill", entityId: c.params.id, reason: body.reason });
      return voidBill(c.db, t.restaurantId, t.outletId, c.params.id, { reason: body.reason, userId: t.userId, role: t.role });
    },
  },
  {
    method: "POST",
    path: "/bills/:id/split",
    handler: async (c) => {
      const body = z
        .object({ splits: z.array(z.object({ lineIds: z.array(z.object({ lineId: z.string(), qty: z.number().int().positive() })).min(1), customerName: z.string().max(100).optional() })).min(2) })
        .parse(c.body);
      const t = authorize(c, "billing.split", { entityType: "bill", entityId: c.params.id });
      return splitBill(c.db, t.restaurantId, t.outletId, c.params.id, { ...body, userId: t.userId, role: t.role });
    },
  },
  {
    method: "POST",
    path: "/bills/:id/print",
    handler: async (c) => {
      const t = authorize(c, "billing.bill", { entityType: "bill", entityId: c.params.id });
      const bill = getBillDetail(c.db, t.restaurantId, c.params.id);
      const id = newId();
      c.db
        .prepare(`INSERT INTO print_jobs (id, restaurant_id, outlet_id, bill_id, printer_name, payload, status, created_at) VALUES (?, ?, ?, ?, 'bill', ?, 'pending', ?)`)
        .run(id, t.restaurantId, t.outletId, c.params.id, JSON.stringify({ type: "BILL", billNumber: bill.bill_number, totalPaise: bill.total_paise }), nowIso());
      return c.db.prepare(`SELECT * FROM print_jobs WHERE id = ?`).get(id);
    },
  },
  {
    method: "GET",
    path: "/credit-notes",
    handler: async (c) => {
      const t = readTenant(c);
      return c.db
        .prepare(
          `SELECT cn.*, b.bill_number FROM credit_notes cn JOIN bills b ON b.id = cn.bill_id WHERE cn.restaurant_id = ? AND cn.outlet_id = ? ORDER BY cn.created_at DESC LIMIT 100`
        )
        .all(t.restaurantId, t.outletId);
    },
  },
  {
    method: "GET",
    path: "/cash-sessions",
    handler: async (c) => {
      const t = readTenant(c);
      return c.db
        .prepare(`SELECT cs.*, u.name AS opened_by_name FROM cash_sessions cs LEFT JOIN users u ON u.id = cs.opened_by WHERE cs.restaurant_id = ? AND cs.outlet_id = ? ORDER BY cs.opened_at DESC LIMIT 30`)
        .all(t.restaurantId, t.outletId);
    },
  },
  {
    method: "GET",
    path: "/cash-sessions/current",
    handler: async (c) => {
      const t = readTenant(c);
      const open = c.db.prepare(`SELECT id FROM cash_sessions WHERE restaurant_id = ? AND outlet_id = ? AND status = 'open' ORDER BY opened_at DESC LIMIT 1`).get(t.restaurantId, t.outletId) as
        | { id: string }
        | undefined;
      if (!open) return { session: null };
      return { session: cashSessionSummary(c.db, t.restaurantId, open.id) };
    },
  },
  {
    method: "POST",
    path: "/cash-sessions/open",
    handler: async (c) => {
      const body = z.object({ openingFloatPaise: z.number().int().min(0).optional().default(0) }).parse(c.body ?? {});
      const t = authorize(c, "cash.manage");
      return openCashSession(c.db, t.restaurantId, t.outletId, t.userId, body.openingFloatPaise);
    },
  },
  {
    method: "POST",
    path: "/cash-sessions/:id/close",
    handler: async (c) => {
      const body = z.object({ countedCashPaise: z.number().int().min(0), notes: z.string().max(500).optional() }).parse(c.body);
      const t = authorize(c, "cash.manage");
      return closeCashSession(c.db, t.restaurantId, t.outletId, c.params.id, { ...body, userId: t.userId });
    },
  },
  {
    method: "GET",
    path: "/expenses",
    handler: async (c) => {
      const t = readTenant(c);
      return c.db
        .prepare(`SELECT e.*, u.name AS created_by_name FROM expenses e LEFT JOIN users u ON u.id = e.created_by WHERE e.restaurant_id = ? AND e.outlet_id = ? ORDER BY e.spent_at DESC LIMIT 100`)
        .all(t.restaurantId, t.outletId);
    },
  },
  {
    method: "POST",
    path: "/expenses",
    handler: async (c) => {
      const t = authorize(c, "cash.manage");
      const body = z
        .object({
          category: z.string().min(1).max(60).optional().default("general"),
          amountPaise: z.number().int().positive(),
          paidFrom: z.enum(["cash", "bank"]).optional().default("cash"),
          note: z.string().max(300).optional(),
          spentAt: z.string().optional(),
        })
        .parse(c.body);
      const openSession = c.db
        .prepare(`SELECT id FROM cash_sessions WHERE restaurant_id = ? AND outlet_id = ? AND status = 'open' ORDER BY opened_at DESC LIMIT 1`)
        .get(t.restaurantId, t.outletId) as { id: string } | undefined;
      const id = newId();
      c.db
        .prepare(`INSERT INTO expenses (id, restaurant_id, outlet_id, category, amount_paise, paid_from, note, spent_at, created_by, cash_session_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, t.restaurantId, t.outletId, body.category, body.amountPaise, body.paidFrom, body.note ?? null, body.spentAt || nowIso(), t.userId, body.paidFrom === "cash" ? openSession?.id ?? null : null, nowIso());
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "cash.expense",
        entityType: "expense",
        entityId: id,
        after: { amountPaise: body.amountPaise, category: body.category, paidFrom: body.paidFrom },
      });
      return c.db.prepare(`SELECT * FROM expenses WHERE id = ?`).get(id);
    },
  },
  {
    method: "GET",
    path: "/reports/day-close",
    handler: async (c) => {
      const t = authorize(c, "reports.view");
      const { dayCloseReport } = await import("../services/reports");
      return dayCloseReport(c.db, t.restaurantId, t.outletId, c.query.get("date"));
    },
  },
];

function subtotalOf(db: import("@/lib/db").DB, restaurantId: string, body: { orderId?: string | null; tableSessionId?: string | null; lines?: { itemId?: string | null; pricePaise?: number; qty: number; variantId?: string | null; modifiers?: { name: string; pricePaise?: number }[] }[] }): number {
  if (body.orderId) {
    const row = db.prepare(`SELECT subtotal_paise FROM orders WHERE id = ? AND restaurant_id = ?`).get(body.orderId, restaurantId) as { subtotal_paise: number } | undefined;
    return row?.subtotal_paise ?? 0;
  }
  if (body.tableSessionId) {
    const row = db
      .prepare(`SELECT COALESCE(SUM(subtotal_paise),0) AS s FROM orders WHERE table_session_id = ? AND restaurant_id = ? AND status NOT IN ('cancelled','rejected')`)
      .get(body.tableSessionId, restaurantId) as { s: number };
    return row.s;
  }
  if (body.lines) {
    return body.lines.reduce((a, l) => a + Math.max(0, l.pricePaise ?? 0) * l.qty, 0);
  }
  return 0;
}

function getWebhookSecret(db: import("@/lib/db").DB, restaurantId: string): string {
  const row = db.prepare(`SELECT value FROM settings WHERE restaurant_id = ? AND key = 'payments.gateway_webhook_secret' AND outlet_id = ''`).get(restaurantId) as
    | { value: string }
    | undefined;
  return row?.value || "";
}
