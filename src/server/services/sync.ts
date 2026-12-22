import { z } from "zod";
import { newId, nowIso, type DB } from "@/lib/db";
import { createOrder } from "./orders";
import { createBill, recordPaymentForBill } from "./billing";

const ENTITY_TABLES: Record<string, { table: string; softDelete: boolean }> = {
  category: { table: "categories", softDelete: true },
  menu_item: { table: "menu_items", softDelete: true },
  item_variant: { table: "item_variants", softDelete: false },
  dining_table: { table: "dining_tables", softDelete: true },
  table_session: { table: "table_sessions", softDelete: false },
  order: { table: "orders", softDelete: true },
  order_line: { table: "order_lines", softDelete: false },
  bill: { table: "bills", softDelete: false },
  bill_line: { table: "bill_lines", softDelete: false },
  payment: { table: "payments", softDelete: false },
};

export type SyncChangeRecord = {
  seq: number;
  entityType: string;
  entityId: string;
  operation: "upsert" | "delete";
  data: Record<string, unknown> | null;
  changedAt: string;
};

export function pullSyncChanges(
  db: DB,
  restaurantId: string,
  outletId: string,
  opts: { since?: number; limit?: number } = {}
) {
  const since = Math.max(0, Math.floor(Number(opts.since ?? 0)) || 0);
  const limit = Math.min(Math.max(1, Math.floor(Number(opts.limit ?? 200)) || 200), 500);
  const rows = db
    .prepare(
      `SELECT seq, entity_type, entity_id, operation, changed_at
       FROM sync_changes
       WHERE restaurant_id = ? AND (outlet_id = ? OR outlet_id = '') AND seq > ?
       ORDER BY seq ASC LIMIT ?`
    )
    .all(restaurantId, outletId, since, limit + 1) as {
    seq: number;
    entity_type: string;
    entity_id: string;
    operation: "upsert" | "delete";
    changed_at: string;
  }[];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const changes: SyncChangeRecord[] = page.map((row) => {
    const meta = ENTITY_TABLES[row.entity_type];
    let operation = row.operation;
    let data: Record<string, unknown> | null = null;
    if (meta) {
      const entity = db
        .prepare(`SELECT * FROM ${meta.table} WHERE id = ? AND restaurant_id = ?`)
        .get(row.entity_id, restaurantId) as Record<string, unknown> | undefined;
      if (!entity || (meta.softDelete && entity.deleted_at != null)) {
        operation = "delete";
      } else {
        data = entity;
        operation = "upsert";
      }
    }
    return {
      seq: row.seq,
      entityType: row.entity_type,
      entityId: row.entity_id,
      operation,
      data,
      changedAt: row.changed_at,
    };
  });
  const nextCursor = page.length ? String(page[page.length - 1].seq) : String(since);
  return { changes, nextCursor, cursor: nextCursor, hasMore };
}

export const syncBatchSchema = z.object({
  batchId: z.string().min(1).max(120).optional(),
  deviceId: z.string().max(80).optional().default("pos"),
  orders: z
    .array(
      z.object({
        clientId: z.string().min(3).max(80),
        channel: z.enum(["dine_in", "takeaway", "delivery"]),
        tableId: z.string().nullable().optional(),
        customerName: z.string().max(100).optional(),
        customerPhone: z.string().max(15).optional(),
        lines: z
          .array(
            z.object({
              itemId: z.string(),
              qty: z.number().int().min(1).max(999),
              variantId: z.string().nullable().optional(),
              modifiers: z
                .array(z.object({ id: z.string().optional(), name: z.string(), pricePaise: z.number().int().optional() }))
                .optional(),
              notes: z.string().max(300).optional(),
            })
          )
          .min(1),
        discountPaise: z.number().int().min(0).optional(),
        notes: z.string().max(500).optional(),
        bill: z
          .object({
            settle: z.boolean().optional().default(false),
            payments: z
              .array(z.object({ method: z.enum(["cash", "upi", "card", "online", "wallet"]), amountPaise: z.number().int().positive() }))
              .optional()
              .default([]),
          })
          .optional(),
      })
    )
    .max(100),
});

export type SyncBatchInput = z.infer<typeof syncBatchSchema>;

export function applySyncBatch(
  db: DB,
  tenant: { restaurantId: string; outletId: string; userId: string; role: string },
  body: SyncBatchInput,
  clientBatchId?: string | null
) {
  const batchKey = clientBatchId || body.batchId || null;
  if (batchKey) {
    const existing = db
      .prepare(`SELECT result_json FROM sync_batches WHERE restaurant_id = ? AND outlet_id = ? AND client_batch_id = ?`)
      .get(tenant.restaurantId, tenant.outletId, batchKey) as { result_json: string | null } | undefined;
    if (existing?.result_json) {
      return { ...(JSON.parse(existing.result_json) as Record<string, unknown>), replayed: true };
    }
  }

  const results: { clientId: string; status: string; orderId?: string; billId?: string; error?: string }[] = [];
  for (const o of body.orders) {
    try {
      const order = createOrder(db, tenant.restaurantId, tenant.outletId, {
        channel: o.channel,
        source: "pos",
        tableId: o.tableId,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        lines: o.lines.map((l) => ({
          itemId: l.itemId,
          qty: l.qty,
          variantId: l.variantId,
          notes: l.notes,
          modifiers: l.modifiers?.map((m) => ({ id: m.id, name: m.name, pricePaise: m.pricePaise ?? 0 })),
        })),
        discountPaise: o.discountPaise,
        notes: o.notes,
        idempotencyKey: o.clientId,
        createdBy: tenant.userId,
      });
      let billId: string | undefined;
      if (o.bill) {
        const existingBill = db
          .prepare(`SELECT id FROM bills WHERE order_id = ? AND restaurant_id = ? AND status NOT IN ('void','split')`)
          .get(order.id, tenant.restaurantId) as { id: string } | undefined;
        const resolvedBillId = existingBill
          ? existingBill.id
          : createBill(db, tenant.restaurantId, tenant.outletId, {
              orderId: order.id,
              createdBy: tenant.userId,
              idempotencyKey: `${o.clientId}:bill`,
            }).id;
        billId = resolvedBillId;
        for (const [index, p] of (o.bill.payments ?? []).entries()) {
          recordPaymentForBill(db, tenant.restaurantId, tenant.outletId, resolvedBillId, {
            method: p.method,
            amountPaise: p.amountPaise,
            receivedBy: tenant.userId,
            role: tenant.role,
            idempotencyKey: `${o.clientId}:pay:${index}:${p.method}:${p.amountPaise}`,
          });
        }
      }
      results.push({ clientId: o.clientId, status: "applied", orderId: order.id, billId });
    } catch (err) {
      results.push({ clientId: o.clientId, status: "error", error: err instanceof Error ? err.message : "Failed" });
    }
  }
  const batchId = newId();
  const result = { batchId, results };
  db.prepare(
    `INSERT INTO sync_batches (id, restaurant_id, outlet_id, device_id, item_count, applied_at, client_batch_id, result_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    batchId,
    tenant.restaurantId,
    tenant.outletId,
    body.deviceId,
    results.filter((r) => r.status === "applied").length,
    nowIso(),
    batchKey,
    JSON.stringify(result)
  );
  return result;
}
