import { z } from "zod";
import { newId, nowIso, tx } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";
import { nextSequence, writeAudit } from "@/lib/audit";
import { authorize, readTenant } from "../guards";
import type { Route } from "../router";

export const noteRoutes: Route[] = [
  {
    method: "GET",
    path: "/notes",
    handler: async (c) => {
      const t = readTenant(c);
      const billId = c.query.get("billId");
      return billId
        ? c.db.prepare(`SELECT * FROM credit_debit_notes WHERE restaurant_id = ? AND outlet_id = ? AND bill_id = ? ORDER BY issued_at DESC`).all(t.restaurantId, t.outletId, billId)
        : c.db.prepare(`SELECT * FROM credit_debit_notes WHERE restaurant_id = ? AND outlet_id = ? ORDER BY issued_at DESC LIMIT 200`).all(t.restaurantId, t.outletId);
    },
  },
  {
    method: "POST",
    path: "/notes",
    handler: async (c) => {
      const t = authorize(c, "billing.bill");
      const body = z
        .object({
          billId: z.string().min(1),
          type: z.enum(["credit", "debit"]),
          amountPaise: z.number().int().positive().max(100_000_000),
          reason: z.string().trim().min(2).max(500),
        })
        .parse(c.body);
      return tx(c.db, () => {
        const bill = c.db
          .prepare(`SELECT * FROM bills WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
          .get(body.billId, t.restaurantId, t.outletId) as { id: string; status: string; total_paise: number; financial_year: string; cgst_paise: number; sgst_paise: number; igst_paise: number } | undefined;
        if (!bill) throw notFound("Bill not found");
        if (bill.status === "void" || bill.status === "draft") throw badRequest("Cannot issue a note for this bill");
        if (body.type === "credit") {
          const credited = c.db
            .prepare(`SELECT COALESCE(SUM(amount_paise), 0) AS total FROM credit_debit_notes WHERE bill_id = ? AND type = 'credit'`)
            .get(bill.id) as { total: number };
          if (credited.total + body.amountPaise > bill.total_paise) throw badRequest("Credit note exceeds bill total");
        }
        const prefix = body.type === "credit" ? "CN" : "DN";
        const seqKey = `${body.type === "credit" ? "credit_note" : "debit_note"}:${bill.financial_year}`;
        const seq = nextSequence(c.db, t.restaurantId, t.outletId, seqKey);
        const noteNumber = `${prefix}/${bill.financial_year}/${String(seq).padStart(4, "0")}`;
        const id = newId();
        const ts = nowIso();
        const billTax = bill.cgst_paise + bill.sgst_paise + bill.igst_paise;
        const taxPaise = bill.total_paise > 0 ? Math.min(body.amountPaise, Math.round((body.amountPaise * billTax) / bill.total_paise)) : 0;
        c.db
          .prepare(
            `INSERT INTO credit_debit_notes (id, restaurant_id, outlet_id, bill_id, note_number, type, amount_paise, tax_paise, reason, status, issued_by, issued_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'issued', ?, ?, ?, ?)`
          )
          .run(id, t.restaurantId, t.outletId, bill.id, noteNumber, body.type, body.amountPaise, taxPaise, body.reason, t.userId, ts, ts, ts);
        writeAudit(c.db, {
          restaurantId: t.restaurantId,
          outletId: t.outletId,
          actorUserId: t.userId,
          actorRole: t.role,
          action: `billing.${body.type}_note_issued`,
          entityType: "credit_debit_note",
          entityId: id,
          after: { billId: bill.id, noteNumber, amountPaise: body.amountPaise, taxPaise, reason: body.reason },
        });
        return c.db.prepare(`SELECT * FROM credit_debit_notes WHERE id = ?`).get(id);
      });
    },
  },
];
