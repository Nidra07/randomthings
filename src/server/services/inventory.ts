import { type DB, newId, nowIso, tx } from "@/lib/db";
import { notify, writeAudit } from "@/lib/audit";
import { badRequest, notFound } from "@/lib/errors";

export type IngredientRow = {
  id: string;
  restaurant_id: string;
  name: string;
  unit: string;
  stock_qty: number;
  low_stock_threshold: number;
  cost_paise_per_unit: number;
  active: number;
};

export function unitConversionFactor(fromUnit: string, toUnit: string): number | null {
  if (fromUnit === toUnit) return 1;
  const weight = { g: 1, kg: 1000 } as Record<string, number>;
  const volume = { ml: 1, l: 1000 } as Record<string, number>;
  if (fromUnit in weight && toUnit in weight) return weight[fromUnit] / weight[toUnit];
  if (fromUnit in volume && toUnit in volume) return volume[fromUnit] / volume[toUnit];
  return null;
}

export function adjustStock(
  db: DB,
  input: {
    restaurantId: string;
    outletId?: string;
    ingredientId: string;
    delta: number;
    reason: "purchase" | "sale" | "wastage" | "adjustment" | "transfer" | "opening" | "cancellation";
    refType?: string | null;
    refId?: string | null;
    note?: string | null;
    userId?: string | null;
    unitCostPaise?: number | null;
  },
  opts: { withinTx?: boolean } = {}
): { ingredient: IngredientRow; balanceAfter: number } {
  const run = () => {
    const ing = db
      .prepare(`SELECT * FROM ingredients WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`)
      .get(input.ingredientId, input.restaurantId) as IngredientRow | undefined;
    if (!ing) throw notFound("Ingredient not found");
    const newQty = Math.round((ing.stock_qty + input.delta) * 1000) / 1000;
    if (newQty < 0 && input.reason === "wastage") {
      throw badRequest(`Cannot waste more than available stock (${ing.stock_qty} ${ing.unit})`);
    }
    const finalQty = newQty;
    let cost = ing.cost_paise_per_unit;
    if (input.reason === "purchase" && input.unitCostPaise && input.delta > 0) {
      const totalQty = Math.max(ing.stock_qty, 0) + input.delta;
      cost = totalQty > 0 ? Math.round((Math.max(ing.stock_qty, 0) * ing.cost_paise_per_unit + input.delta * input.unitCostPaise) / totalQty) : input.unitCostPaise;
    }
    db.prepare(`UPDATE ingredients SET stock_qty = ?, cost_paise_per_unit = ?, updated_at = ? WHERE id = ?`).run(
      finalQty,
      cost,
      nowIso(),
      ing.id
    );
    db.prepare(
      `INSERT INTO stock_movements (id, restaurant_id, outlet_id, ingredient_id, delta, balance_after, reason, ref_type, ref_id, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId(),
      input.restaurantId,
      input.outletId || "",
      ing.id,
      input.delta,
      finalQty,
      input.reason,
      input.refType ?? null,
      input.refId ?? null,
      input.note ?? null,
      input.userId ?? null,
      nowIso()
    );
    if (ing.low_stock_threshold > 0 && ing.stock_qty > ing.low_stock_threshold && finalQty <= ing.low_stock_threshold) {
      notify(db, {
        restaurantId: input.restaurantId,
        outletId: input.outletId,
        type: "low_stock",
        title: `Low stock: ${ing.name}`,
        body: `${finalQty} ${ing.unit} remaining (threshold ${ing.low_stock_threshold} ${ing.unit})`,
      });
    }
    if (ing.stock_qty >= 0 && finalQty < 0) {
      notify(db, {
        restaurantId: input.restaurantId,
        outletId: input.outletId,
        type: "negative_stock",
        title: `Negative stock: ${ing.name}`,
        body: `${finalQty} ${ing.unit} after ${input.reason}`,
      });
    }
    return { ingredient: { ...ing, stock_qty: finalQty, cost_paise_per_unit: cost }, balanceAfter: finalQty };
  };
  return opts.withinTx ? run() : tx(db, run);
}

export function deductForOrderLines(
  db: DB,
  args: {
    restaurantId: string;
    outletId: string;
    orderId: string;
    lines: { item_id: string | null; qty: number }[];
    userId?: string | null;
  }
): void {
  if (args.lines.length === 0) return;
  const recipes = db.prepare(
    `SELECT r.item_id, r.ingredient_id, r.qty, r.unit, i.unit AS ingredient_unit
     FROM recipe_lines r
     JOIN ingredients i ON i.id = r.ingredient_id AND i.deleted_at IS NULL
     WHERE r.restaurant_id = ?`
  ).all(args.restaurantId) as { item_id: string; ingredient_id: string; qty: number; unit: string; ingredient_unit: string }[];
  if (recipes.length === 0) return;
  const byItem = new Map<string, { ingredient_id: string; qty: number; unit: string; ingredient_unit: string }[]>();
  for (const r of recipes) {
    const list = byItem.get(r.item_id) ?? [];
    list.push(r);
    byItem.set(r.item_id, list);
  }
  const needed = new Map<string, number>();
  for (const line of args.lines) {
    if (!line.item_id) continue;
    for (const r of byItem.get(line.item_id) ?? []) {
      const factor = unitConversionFactor(r.unit, r.ingredient_unit) ?? 1;
      needed.set(r.ingredient_id, (needed.get(r.ingredient_id) ?? 0) + r.qty * factor * line.qty);
    }
  }
  for (const [ingredientId, qty] of needed) {
    adjustStock(
      db,
      {
        restaurantId: args.restaurantId,
        outletId: args.outletId,
        ingredientId,
        delta: -qty,
        reason: "sale",
        refType: "order",
        refId: args.orderId,
        userId: args.userId,
      },
      { withinTx: true }
    );
  }
}

export function restockForOrder(
  db: DB,
  args: { restaurantId: string; outletId: string; orderId: string; userId?: string | null }
): void {
  const lines = db
    .prepare(`SELECT item_id, qty FROM order_lines WHERE order_id = ? AND status != 'cancelled' AND item_id IS NOT NULL`)
    .all(args.orderId) as { item_id: string; qty: number }[];
  const already = db
    .prepare(`SELECT 1 FROM stock_movements WHERE restaurant_id = ? AND ref_type = 'order' AND ref_id = ? AND reason = 'cancellation' LIMIT 1`)
    .get(args.restaurantId, args.orderId);
  if (already) return;
  const recipes = db
    .prepare(
      `SELECT r.item_id, r.ingredient_id, r.qty, r.unit, i.unit AS ingredient_unit
       FROM recipe_lines r JOIN ingredients i ON i.id = r.ingredient_id WHERE r.restaurant_id = ?`
    )
    .all(args.restaurantId) as { item_id: string; ingredient_id: string; qty: number; unit: string; ingredient_unit: string }[];
  const needed = new Map<string, number>();
  for (const line of lines) {
    for (const r of recipes.filter((x) => x.item_id === line.item_id)) {
      const factor = unitConversionFactor(r.unit, r.ingredient_unit) ?? 1;
      needed.set(r.ingredient_id, (needed.get(r.ingredient_id) ?? 0) + r.qty * factor * line.qty);
    }
  }
  for (const [ingredientId, qty] of needed) {
    adjustStock(
      db,
      {
        restaurantId: args.restaurantId,
        outletId: args.outletId,
        ingredientId,
        delta: qty,
        reason: "cancellation",
        refType: "order",
        refId: args.orderId,
        userId: args.userId,
      },
      { withinTx: true }
    );
  }
}

export function recordPurchase(
  db: DB,
  input: {
    restaurantId: string;
    outletId: string;
    vendorId?: string | null;
    invoiceNo?: string | null;
    purchasedAt?: string;
    userId?: string | null;
    lines: { ingredientId: string; qty: number; unitCostPaise: number }[];
  }
) {
  if (!input.lines?.length) throw badRequest("Purchase needs at least one line");
  return tx(db, () => {
    const purchaseId = newId();
    const total = input.lines.reduce((a, l) => a + Math.round(l.qty * l.unitCostPaise), 0);
    db.prepare(
      `INSERT INTO purchases (id, restaurant_id, outlet_id, vendor_id, invoice_no, total_paise, purchased_at, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      purchaseId,
      input.restaurantId,
      input.outletId,
      input.vendorId ?? null,
      input.invoiceNo ?? null,
      total,
      input.purchasedAt || nowIso(),
      input.userId ?? null,
      nowIso()
    );
    for (const l of input.lines) {
      db.prepare(
        `INSERT INTO purchase_lines (id, restaurant_id, purchase_id, ingredient_id, qty, unit_cost_paise) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(newId(), input.restaurantId, purchaseId, l.ingredientId, l.qty, l.unitCostPaise);
      adjustStock(
        db,
        {
          restaurantId: input.restaurantId,
          outletId: input.outletId,
          ingredientId: l.ingredientId,
          delta: l.qty,
          reason: "purchase",
          refType: "purchase",
          refId: purchaseId,
          userId: input.userId,
          unitCostPaise: l.unitCostPaise,
        },
        { withinTx: true }
      );
    }
    writeAudit(db, {
      restaurantId: input.restaurantId,
      outletId: input.outletId,
      actorUserId: input.userId,
      action: "inventory.purchase",
      entityType: "purchase",
      entityId: purchaseId,
      after: { totalPaise: total, lines: input.lines.length },
    });
    return { id: purchaseId, totalPaise: total };
  });
}

export function recordWastage(
  db: DB,
  input: { restaurantId: string; outletId: string; ingredientId: string; qty: number; reason?: string; userId?: string | null }
) {
  if (input.qty <= 0) throw badRequest("Wastage quantity must be positive");
  return tx(db, () => {
    const id = newId();
    const { balanceAfter } = adjustStock(
      db,
      {
        restaurantId: input.restaurantId,
        outletId: input.outletId,
        ingredientId: input.ingredientId,
        delta: -input.qty,
        reason: "wastage",
        refType: "wastage",
        refId: id,
        note: input.reason,
        userId: input.userId,
      },
      { withinTx: true }
    );
    db.prepare(
      `INSERT INTO wastages (id, restaurant_id, outlet_id, ingredient_id, qty, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, input.restaurantId, input.outletId, input.ingredientId, input.qty, input.reason ?? null, input.userId ?? null, nowIso());
    writeAudit(db, {
      restaurantId: input.restaurantId,
      outletId: input.outletId,
      actorUserId: input.userId ?? null,
      action: "inventory.wastage",
      entityType: "ingredient",
      entityId: input.ingredientId,
      after: { wastageId: id, qty: input.qty, balance: balanceAfter, reason: input.reason ?? null },
    });
    return { id, balanceAfter };
  });
}
