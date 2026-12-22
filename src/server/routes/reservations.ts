import { z } from "zod";
import { newId, nowIso, tx } from "@/lib/db";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { authorize, readTenant } from "../guards";
import type { Route } from "../router";
import { assertSlotCapacity, dayBounds, slotRemaining } from "../services/reservations";
import { recordPaymentForBill } from "../services/billing";

export const reservationRoutes: Route[] = [
  {
    method: "GET",
    path: "/slots",
    handler: async (c) => {
      const t = readTenant(c);
      return c.db.prepare(`SELECT * FROM slots WHERE restaurant_id = ? AND outlet_id = ? ORDER BY start_time`).all(t.restaurantId, t.outletId);
    },
  },
  {
    method: "POST",
    path: "/slots",
    handler: async (c) => {
      const t = authorize(c, "reservations.manage");
      const body = z
        .object({
          name: z.string().min(1).max(60),
          startTime: z.string().regex(/^\d{2}:\d{2}$/),
          endTime: z.string().regex(/^\d{2}:\d{2}$/),
          capacity: z.number().int().min(1).max(5000).optional().default(20),
        })
        .parse(c.body);
      if (body.startTime >= body.endTime) throw badRequest("End time must be after start time");
      const id = newId();
      c.db
        .prepare(`INSERT INTO slots (id, restaurant_id, outlet_id, name, start_time, end_time, capacity, active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`)
        .run(id, t.restaurantId, t.outletId, body.name.trim(), body.startTime, body.endTime, body.capacity);
      return c.db.prepare(`SELECT * FROM slots WHERE id = ?`).get(id);
    },
  },
  {
    method: "PATCH",
    path: "/slots/:id",
    handler: async (c) => {
      const t = authorize(c, "reservations.manage");
      const body = z
        .object({ name: z.string().min(1).max(60).optional(), startTime: z.string().regex(/^\d{2}:\d{2}$/).optional(), endTime: z.string().regex(/^\d{2}:\d{2}$/).optional(), capacity: z.number().int().min(1).max(5000).optional(), active: z.boolean().optional() })
        .parse(c.body);
      const slot = c.db.prepare(`SELECT * FROM slots WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`).get(c.params.id, t.restaurantId, t.outletId) as
        | { id: string; name: string; start_time: string; end_time: string; capacity: number; active: number }
        | undefined;
      if (!slot) throw notFound("Slot not found");
      c.db
        .prepare(`UPDATE slots SET name = ?, start_time = ?, end_time = ?, capacity = ?, active = ? WHERE id = ? AND restaurant_id = ?`)
        .run(body.name?.trim() ?? slot.name, body.startTime ?? slot.start_time, body.endTime ?? slot.end_time, body.capacity ?? slot.capacity, body.active != null ? (body.active ? 1 : 0) : slot.active, slot.id, t.restaurantId);
      return c.db.prepare(`SELECT * FROM slots WHERE id = ?`).get(slot.id);
    },
  },
  {
    method: "GET",
    path: "/reservations",
    handler: async (c) => {
      const t = readTenant(c);
      const date = c.query.get("date") || "";
      const status = c.query.get("status") || "";
      const rows = c.db
        .prepare(
          `SELECT r.*, s.name AS slot_name, s.start_time, s.end_time, t.name AS table_name
           FROM reservations r LEFT JOIN slots s ON s.id = r.slot_id LEFT JOIN dining_tables t ON t.id = r.table_id
           WHERE r.restaurant_id = ? AND r.outlet_id = ?
             AND (? = '' OR date(r.reserved_at) = ?)
             AND (? = '' OR r.status = ?)
           ORDER BY r.reserved_at ASC LIMIT 300`
        )
        .all(t.restaurantId, t.outletId, date, date, status, status);
      return rows;
    },
  },
  {
    method: "POST",
    path: "/reservations",
    handler: async (c) => {
      const t = authorize(c, "reservations.manage");
      const body = z
        .object({
          customerName: z.string().min(1).max(100),
          phone: z.string().regex(/^\d{10}$/),
          partySize: z.number().int().min(1).max(50),
          slotId: z.string(),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          reservedAt: z.string().optional(),
          tableId: z.string().nullable().optional(),
          notes: z.string().max(500).optional(),
          depositPaise: z.number().int().min(0).optional().default(0),
          status: z.enum(["pending", "confirmed"]).optional().default("confirmed"),
        })
        .parse(c.body);
      let reservedAt = body.reservedAt;
      const slot = c.db.prepare(`SELECT * FROM slots WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND active = 1`).get(body.slotId, t.restaurantId, t.outletId) as
        | { id: string; start_time: string }
        | undefined;
      if (!slot) throw badRequest("Invalid slot");
      if (!reservedAt) {
        if (!body.date) throw badRequest("Provide date or reservedAt");
        reservedAt = `${body.date}T${slot.start_time}:00.000Z`;
      }
      assertSlotCapacity(c.db, t.restaurantId, t.outletId, body.slotId, reservedAt, body.partySize);
      const id = newId();
      const ts = nowIso();
      tx(c.db, () => {
        c.db
          .prepare(
            `INSERT INTO reservations (id, restaurant_id, outlet_id, customer_name, phone, party_size, slot_id, reserved_at, status, table_id, notes, deposit_paise, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(id, t.restaurantId, t.outletId, body.customerName.trim(), body.phone, body.partySize, body.slotId, reservedAt, body.status, body.tableId ?? null, body.notes ?? null, body.depositPaise, ts, ts);
        if (body.depositPaise > 0) {
          c.db
            .prepare(
              `INSERT INTO booking_deposits (id, restaurant_id, outlet_id, reservation_id, amount_paise, status, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`
            )
            .run(newId(), t.restaurantId, t.outletId, id, body.depositPaise, ts, ts);
        }
      });
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "reservation.created",
        entityType: "reservation",
        entityId: id,
        after: { customerName: body.customerName.trim(), partySize: body.partySize, slotId: body.slotId, reservedAt, depositPaise: body.depositPaise, status: body.status },
      });
      return c.db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(id);
    },
  },
  {
    method: "PATCH",
    path: "/reservations/:id",
    handler: async (c) => {
      const t = authorize(c, "reservations.manage");
      const body = z
        .object({
          status: z.enum(["pending", "confirmed", "seated", "cancelled", "no_show", "completed"]).optional(),
          tableId: z.string().nullable().optional(),
          notes: z.string().max(500).optional(),
          partySize: z.number().int().min(1).max(50).optional(),
        })
        .parse(c.body);
      return tx(c.db, () => {
        const r = c.db.prepare(`SELECT * FROM reservations WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`).get(c.params.id, t.restaurantId, t.outletId) as
          | { id: string; status: string; slot_id: string | null; reserved_at: string; party_size: number; table_id: string | null; notes: string | null }
          | undefined;
        if (!r) throw notFound("Reservation not found");
        if (body.partySize && r.slot_id && body.partySize !== r.party_size) {
          assertSlotCapacity(c.db, t.restaurantId, t.outletId, r.slot_id, r.reserved_at, body.partySize, r.id);
        }
        c.db
          .prepare(`UPDATE reservations SET status = ?, table_id = ?, notes = ?, party_size = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`)
          .run(body.status ?? r.status, body.tableId !== undefined ? body.tableId : r.table_id, body.notes ?? r.notes, body.partySize ?? r.party_size, nowIso(), r.id, t.restaurantId);
        if (body.status === "seated" && body.tableId) {
          const open = c.db.prepare(`SELECT id FROM table_sessions WHERE table_id = ? AND restaurant_id = ? AND status = 'open'`).get(body.tableId, t.restaurantId);
          if (!open) {
            c.db
              .prepare(`INSERT INTO table_sessions (id, restaurant_id, outlet_id, table_id, status, guest_count, opened_at, opened_by) VALUES (?, ?, ?, ?, 'open', ?, ?, ?)`)
              .run(newId(), t.restaurantId, t.outletId, body.tableId, body.partySize ?? r.party_size, nowIso(), t.userId);
            c.db.prepare(`UPDATE dining_tables SET status = 'occupied', updated_at = ? WHERE id = ?`).run(nowIso(), body.tableId);
          }
        }
        writeAudit(c.db, {
          restaurantId: t.restaurantId,
          outletId: t.outletId,
          actorUserId: t.userId,
          actorRole: t.role,
          action: "reservation.updated",
          entityType: "reservation",
          entityId: r.id,
          before: { status: r.status, tableId: r.table_id, partySize: r.party_size },
          after: { status: body.status ?? r.status, tableId: body.tableId !== undefined ? body.tableId : r.table_id, partySize: body.partySize ?? r.party_size },
        });
        return c.db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(r.id);
      });
    },
  },
  {
    method: "GET",
    path: "/reservations/:id/deposits",
    handler: async (c) => {
      const t = readTenant(c);
      const r = c.db.prepare(`SELECT id FROM reservations WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`).get(c.params.id, t.restaurantId, t.outletId);
      if (!r) throw notFound("Reservation not found");
      return c.db
        .prepare(`SELECT * FROM booking_deposits WHERE restaurant_id = ? AND reservation_id = ? ORDER BY created_at`)
        .all(t.restaurantId, c.params.id);
    },
  },
  {
    method: "POST",
    path: "/reservations/:id/deposits",
    handler: async (c) => {
      const t = authorize(c, "reservations.manage");
      const body = z
        .object({
          amountPaise: z.number().int().min(0).max(100_000_000).optional(),
          action: z.enum(["pay", "refund", "forfeit", "apply"]).optional().default("pay"),
          method: z.string().max(30).optional(),
          billId: z.string().optional(),
        })
        .parse(c.body);
      return tx(c.db, () => {
        const r = c.db
          .prepare(`SELECT id, deposit_paise FROM reservations WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
          .get(c.params.id, t.restaurantId, t.outletId) as { id: string; deposit_paise: number } | undefined;
        if (!r) throw notFound("Reservation not found");
        const ts = nowIso();
        let deposit = c.db
          .prepare(`SELECT * FROM booking_deposits WHERE reservation_id = ? AND restaurant_id = ? ORDER BY created_at DESC LIMIT 1`)
          .get(r.id, t.restaurantId) as { id: string; amount_paise: number; status: string; applied_bill_id: string | null } | undefined;
        if (!deposit) {
          const amount = body.amountPaise ?? r.deposit_paise;
          if (amount <= 0) throw badRequest("Deposit amount is required");
          const id = newId();
          c.db
            .prepare(
              `INSERT INTO booking_deposits (id, restaurant_id, outlet_id, reservation_id, amount_paise, status, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`
            )
            .run(id, t.restaurantId, t.outletId, r.id, amount, ts, ts);
          deposit = { id, amount_paise: amount, status: "pending", applied_bill_id: null };
        }
        if (body.action === "pay") {
          if (deposit.status !== "pending") throw conflict("Deposit is not pending");
          c.db
            .prepare(`UPDATE booking_deposits SET status = 'paid', method = ?, paid_at = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`)
            .run(body.method ?? "cash", ts, ts, deposit.id, t.restaurantId);
        } else if (body.action === "refund") {
          if (!["pending", "paid"].includes(deposit.status)) throw conflict("Deposit cannot be refunded");
          c.db
            .prepare(`UPDATE booking_deposits SET status = 'refunded', refunded_at = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`)
            .run(ts, ts, deposit.id, t.restaurantId);
        } else if (body.action === "forfeit") {
          if (!["pending", "paid"].includes(deposit.status)) throw conflict("Deposit cannot be forfeited");
          c.db
            .prepare(`UPDATE booking_deposits SET status = 'forfeited', updated_at = ? WHERE id = ? AND restaurant_id = ?`)
            .run(ts, deposit.id, t.restaurantId);
        } else {
          if (deposit.status === "applied") {
            if (deposit.applied_bill_id !== body.billId) throw conflict("Deposit is already applied to another bill");
            return c.db.prepare(`SELECT * FROM booking_deposits WHERE id = ?`).get(deposit.id);
          }
          if (deposit.status !== "paid") throw conflict("Only a paid deposit can be applied to a bill");
          if (!body.billId) throw badRequest("billId is required");
          const bill = c.db
            .prepare(`SELECT id, status, total_paise, paid_paise FROM bills WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
            .get(body.billId, t.restaurantId, t.outletId) as { id: string; status: string; total_paise: number; paid_paise: number } | undefined;
          if (!bill) throw notFound("Bill not found");
          if (bill.status === "void") throw conflict("Cannot apply a deposit to a voided bill");
          const due = bill.total_paise - bill.paid_paise;
          if (deposit.amount_paise > due) throw conflict("Deposit exceeds bill balance due");
          recordPaymentForBill(c.db, t.restaurantId, t.outletId, bill.id, {
            method: "deposit",
            amountPaise: deposit.amount_paise,
            idempotencyKey: `booking-deposit:${deposit.id}`,
            receivedBy: t.userId,
            role: t.role,
          });
          c.db
            .prepare(`UPDATE booking_deposits SET status = 'applied', applied_bill_id = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`)
            .run(bill.id, ts, deposit.id, t.restaurantId);
        }
        writeAudit(c.db, {
          restaurantId: t.restaurantId,
          outletId: t.outletId,
          actorUserId: t.userId,
          actorRole: t.role,
          action: "reservation.deposit_updated",
          entityType: "booking_deposit",
          entityId: deposit.id,
          before: { status: deposit.status, amountPaise: deposit.amount_paise },
          after: {
            action: body.action,
            status: body.action === "pay" ? "paid" : body.action === "refund" ? "refunded" : body.action === "forfeit" ? "forfeited" : "applied",
            billId: body.billId ?? null,
          },
        });
        return c.db.prepare(`SELECT * FROM booking_deposits WHERE id = ?`).get(deposit.id);
      });
    },
  },
];
