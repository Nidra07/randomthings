import { z } from "zod";
import { newId, nowIso, tx } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { authorize, readTenant } from "../guards";
import type { Route } from "../router";
import { adjustStock, recordPurchase, recordWastage, unitConversionFactor } from "../services/inventory";
import { runPurchaseScan } from "../services/ai";

const ingredientSchema = z.object({
  name: z.string().min(1).max(120),
  unit: z.enum(["g", "kg", "ml", "l", "pcs"]).default("g"),
  stockQty: z.number().min(0).max(10_000_000).optional().default(0),
  lowStockThreshold: z.number().min(0).max(10_000_000).optional().default(0),
  costPaisePerUnit: z.number().int().min(0).max(100_000_000).optional().default(0),
});

export const inventoryRoutes: Route[] = [
  {
    method: "GET",
    path: "/ingredients",
    handler: async (c) => {
      const t = authorize(c, "inventory.view");
      const rows = c.db
        .prepare(`SELECT * FROM ingredients WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY name ASC`)
        .all(t.restaurantId) as { stock_qty: number; low_stock_threshold: number }[];
      const filtered = c.query.get("lowStock") === "true" ? rows.filter((r) => r.low_stock_threshold > 0 && r.stock_qty <= r.low_stock_threshold) : rows;
      return filtered.map((r) => ({
        ...r,
        low_stock: r.low_stock_threshold > 0 && r.stock_qty <= r.low_stock_threshold,
        stock_value_paise: Math.round(r.stock_qty * ((r as unknown as { cost_paise_per_unit: number }).cost_paise_per_unit || 0)),
      }));
    },
  },
  {
    method: "POST",
    path: "/ingredients",
    handler: async (c) => {
      const t = authorize(c, "inventory.manage");
      const body = ingredientSchema.parse(c.body);
      const id = newId();
      const ts = nowIso();
      tx(c.db, () => {
        c.db
          .prepare(
            `INSERT INTO ingredients (id, restaurant_id, name, unit, stock_qty, low_stock_threshold, cost_paise_per_unit, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
          )
          .run(id, t.restaurantId, body.name.trim(), body.unit, body.stockQty, body.lowStockThreshold, body.costPaisePerUnit, ts, ts);
        if (body.stockQty > 0) {
          c.db
            .prepare(
              `INSERT INTO stock_movements (id, restaurant_id, outlet_id, ingredient_id, delta, balance_after, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, 'opening', ?, ?)`
            )
            .run(newId(), t.restaurantId, t.outletId, id, body.stockQty, body.stockQty, t.userId, ts);
        }
      });
      return c.db.prepare(`SELECT * FROM ingredients WHERE id = ?`).get(id);
    },
  },
  {
    method: "PATCH",
    path: "/ingredients/:id",
    handler: async (c) => {
      const t = authorize(c, "inventory.manage");
      const body = ingredientSchema.partial().parse(c.body);
      const ing = c.db.prepare(`SELECT * FROM ingredients WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(c.params.id, t.restaurantId) as
        | { id: string; name: string; unit: string; stock_qty: number; low_stock_threshold: number; cost_paise_per_unit: number; active: number }
        | undefined;
      if (!ing) throw notFound("Ingredient not found");
      c.db
        .prepare(`UPDATE ingredients SET name = ?, unit = ?, low_stock_threshold = ?, cost_paise_per_unit = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`)
        .run(
          body.name?.trim() ?? ing.name,
          body.unit ?? ing.unit,
          body.lowStockThreshold ?? ing.low_stock_threshold,
          body.costPaisePerUnit ?? ing.cost_paise_per_unit,
          nowIso(),
          ing.id,
          t.restaurantId
        );
      return c.db.prepare(`SELECT * FROM ingredients WHERE id = ?`).get(ing.id);
    },
  },
  {
    method: "DELETE",
    path: "/ingredients/:id",
    handler: async (c) => {
      const t = authorize(c, "inventory.manage");
      const res = c.db
        .prepare(`UPDATE ingredients SET deleted_at = ?, updated_at = ? WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`)
        .run(nowIso(), nowIso(), c.params.id, t.restaurantId);
      if (res.changes === 0) throw notFound("Ingredient not found");
      return { ok: true };
    },
  },
  {
    method: "POST",
    path: "/ingredients/:id/adjust",
    handler: async (c) => {
      const t = authorize(c, "inventory.manage");
      const body = z.object({ delta: z.number().min(-1_000_000).max(1_000_000), note: z.string().max(300).optional() }).parse(c.body);
      if (body.delta === 0) throw badRequest("Adjustment delta cannot be zero");
      const result = adjustStock(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        ingredientId: c.params.id,
        delta: body.delta,
        reason: "adjustment",
        refType: "manual",
        note: body.note ?? null,
        userId: t.userId,
      });
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "inventory.adjusted",
        entityType: "ingredient",
        entityId: c.params.id,
        before: { stockQty: result.balanceAfter - body.delta },
        after: { stockQty: result.balanceAfter, delta: body.delta, note: body.note ?? null },
      });
      return result;
    },
  },
  {
    method: "GET",
    path: "/ingredients/:id/movements",
    handler: async (c) => {
      const t = authorize(c, "inventory.view");
      return c.db
        .prepare(`SELECT * FROM stock_movements WHERE restaurant_id = ? AND ingredient_id = ? ORDER BY created_at DESC LIMIT 100`)
        .all(t.restaurantId, c.params.id);
    },
  },
  {
    method: "GET",
    path: "/recipes",
    handler: async (c) => {
      const t = authorize(c, "inventory.view");
      const itemId = c.query.get("itemId");
      const rows = itemId
        ? c.db
            .prepare(
              `SELECT r.*, i.name AS ingredient_name, i.unit AS ingredient_unit FROM recipe_lines r JOIN ingredients i ON i.id = r.ingredient_id WHERE r.restaurant_id = ? AND r.item_id = ?`
            )
            .all(t.restaurantId, itemId)
        : c.db
            .prepare(
              `SELECT r.*, i.name AS ingredient_name, i.unit AS ingredient_unit, m.name AS item_name FROM recipe_lines r JOIN ingredients i ON i.id = r.ingredient_id JOIN menu_items m ON m.id = r.item_id WHERE r.restaurant_id = ?`
            )
            .all(t.restaurantId);
      return rows;
    },
  },
  {
    method: "PUT",
    path: "/recipes/:itemId",
    handler: async (c) => {
      const t = authorize(c, "inventory.manage");
      const body = z
        .object({
          ingredients: z
            .array(
              z.object({
                ingredientId: z.string(),
                qty: z.number().positive().max(1_000_000),
                unit: z.enum(["g", "kg", "ml", "l", "pcs"]).optional(),
              })
            )
            .min(1),
        })
        .parse(c.body);
      const item = c.db.prepare(`SELECT id FROM menu_items WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(c.params.itemId, t.restaurantId);
      if (!item) throw notFound("Menu item not found");
      const seen = new Set<string>();
      const prepared = body.ingredients.map((row) => {
        if (seen.has(row.ingredientId)) throw badRequest("Duplicate ingredient in recipe");
        seen.add(row.ingredientId);
        const ing = c.db.prepare(`SELECT id, unit FROM ingredients WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(row.ingredientId, t.restaurantId) as
          | { id: string; unit: string }
          | undefined;
        if (!ing) throw badRequest("Invalid ingredient in recipe");
        const unit = row.unit ?? ing.unit;
        if (unitConversionFactor(unit, ing.unit) === null) throw badRequest(`Unit ${unit} is incompatible with ingredient unit ${ing.unit}`);
        return { ingredientId: row.ingredientId, qty: row.qty, unit };
      });
      const ts = nowIso();
      tx(c.db, () => {
        c.db.prepare(`DELETE FROM recipe_lines WHERE item_id = ? AND restaurant_id = ?`).run(c.params.itemId, t.restaurantId);
        for (const row of prepared) {
          c.db
            .prepare(
              `INSERT INTO recipe_lines (id, restaurant_id, outlet_id, item_id, ingredient_id, qty, unit, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(newId(), t.restaurantId, t.outletId, c.params.itemId, row.ingredientId, row.qty, row.unit, ts, ts);
        }
      });
      return c.db.prepare(`SELECT * FROM recipe_lines WHERE restaurant_id = ? AND item_id = ?`).all(t.restaurantId, c.params.itemId);
    },
  },
  {
    method: "GET",
    path: "/vendors",
    handler: async (c) => {
      const t = authorize(c, "inventory.view");
      return c.db.prepare(`SELECT * FROM vendors WHERE restaurant_id = ? ORDER BY name`).all(t.restaurantId);
    },
  },
  {
    method: "POST",
    path: "/vendors",
    handler: async (c) => {
      const t = authorize(c, "inventory.manage");
      const body = z.object({ name: z.string().min(1).max(120), phone: z.string().max(15).optional().default(""), gstin: z.string().max(20).optional() }).parse(c.body);
      const id = newId();
      c.db.prepare(`INSERT INTO vendors (id, restaurant_id, name, phone, gstin, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(id, t.restaurantId, body.name.trim(), body.phone, body.gstin ?? null, nowIso());
      return c.db.prepare(`SELECT * FROM vendors WHERE id = ?`).get(id);
    },
  },
  {
    method: "GET",
    path: "/purchases",
    handler: async (c) => {
      const t = authorize(c, "inventory.view");
      return c.db
        .prepare(
          `SELECT p.*, v.name AS vendor_name, (SELECT COUNT(*) FROM purchase_lines pl WHERE pl.purchase_id = p.id) AS line_count
           FROM purchases p LEFT JOIN vendors v ON v.id = p.vendor_id WHERE p.restaurant_id = ? ORDER BY p.purchased_at DESC LIMIT 100`
        )
        .all(t.restaurantId);
    },
  },
  {
    method: "POST",
    path: "/purchases",
    handler: async (c) => {
      const t = authorize(c, "inventory.manage");
      const body = z
        .object({
          vendorId: z.string().nullable().optional(),
          invoiceNo: z.string().max(60).nullable().optional(),
          purchasedAt: z.string().optional(),
          lines: z.array(z.object({ ingredientId: z.string(), qty: z.number().positive(), unitCostPaise: z.number().int().min(0) })).min(1),
        })
        .parse(c.body);
      return recordPurchase(c.db, { ...body, restaurantId: t.restaurantId, outletId: t.outletId, userId: t.userId });
    },
  },
  {
    method: "POST",
    path: "/wastages",
    handler: async (c) => {
      const t = authorize(c, "inventory.manage");
      const body = z.object({ ingredientId: z.string(), qty: z.number().positive(), reason: z.string().max(300).optional() }).parse(c.body);
      return recordWastage(c.db, { ...body, restaurantId: t.restaurantId, outletId: t.outletId, userId: t.userId });
    },
  },
  {
    method: "GET",
    path: "/batches",
    handler: async (c) => {
      const t = authorize(c, "inventory.view");
      const expiringWithinDays = Number(c.query.get("expiringWithinDays") || 0);
      const cutoff = expiringWithinDays > 0 ? new Date(Date.now() + expiringWithinDays * 86400_000).toISOString().slice(0, 10) : null;
      return c.db
        .prepare(
          `SELECT b.*, i.name AS ingredient_name, i.unit
           FROM batches b JOIN ingredients i ON i.id = b.ingredient_id
           WHERE b.restaurant_id = ? AND b.outlet_id = ? AND b.qty > 0
             AND (? IS NULL OR (b.expiry_date IS NOT NULL AND b.expiry_date <= ?))
           ORDER BY COALESCE(b.expiry_date, '9999-12-31'), b.created_at`
        )
        .all(t.restaurantId, t.outletId, cutoff, cutoff);
    },
  },
  {
    method: "POST",
    path: "/batches",
    handler: async (c) => {
      const t = authorize(c, "inventory.manage");
      const body = z
        .object({
          ingredientId: z.string().min(1),
          batchNo: z.string().trim().min(1).max(80),
          qty: z.number().positive().max(10_000_000),
          expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
          unitCostPaise: z.number().int().min(0).max(100_000_000).optional().default(0),
        })
        .parse(c.body);
      const ing = c.db
        .prepare(`SELECT id FROM ingredients WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`)
        .get(body.ingredientId, t.restaurantId);
      if (!ing) throw notFound("Ingredient not found");
      const id = newId();
      const ts = nowIso();
      return tx(c.db, () => {
        c.db
          .prepare(
            `INSERT INTO batches (id, restaurant_id, outlet_id, ingredient_id, batch_no, qty, expiry_date, unit_cost_paise, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(id, t.restaurantId, t.outletId, body.ingredientId, body.batchNo, body.qty, body.expiryDate ?? null, body.unitCostPaise, ts, ts);
        adjustStock(
          c.db,
          {
            restaurantId: t.restaurantId,
            outletId: t.outletId,
            ingredientId: body.ingredientId,
            delta: body.qty,
            reason: "purchase",
            refType: "batch",
            refId: id,
            userId: t.userId,
            unitCostPaise: body.unitCostPaise || null,
          },
          { withinTx: true }
        );
        return c.db.prepare(`SELECT * FROM batches WHERE id = ?`).get(id);
      });
    },
  },
  {
    method: "POST",
    path: "/purchases/scan",
    handler: async (c) => {
      const t = authorize(c, "inventory.manage");
      const body = z
        .object({
          fileName: z.string().trim().min(1).max(200),
          mime: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"]),
          dataBase64: z.string().min(1),
        })
        .parse(c.body);
      return runPurchaseScan(c.db, t, body);
    },
  },
];
