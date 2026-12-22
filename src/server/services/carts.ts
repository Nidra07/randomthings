import { newId, nowIso, type DB } from "@/lib/db";
import { badRequest, conflict } from "@/lib/errors";

export type CartItem = {
  itemId: string;
  qty: number;
  variantId?: string | null;
  modifiers?: { id?: string; name?: string }[];
  notes?: string;
};

export type CartRow = {
  id: string;
  restaurant_id: string;
  outlet_id: string;
  table_id: string | null;
  session_id: string;
  status: "active" | "converted" | "expired" | "abandoned";
  items_json: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
};

function validateItems(db: DB, restaurantId: string, outletId: string, items: CartItem[]): CartItem[] {
  if (!items.length) throw badRequest("Cart needs at least one item");
  const seen = new Map<string, number>();
  for (const item of items) {
    if (!item.itemId) throw badRequest("Cart item needs itemId");
    if (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > 99) throw badRequest("Invalid item quantity");
    const row = db
      .prepare(
        `SELECT id FROM menu_items
         WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL AND available = 1`
      )
      .get(item.itemId, restaurantId) as { id: string } | undefined;
    if (!row) throw badRequest(`Menu item not available: ${item.itemId}`);
    if (item.variantId) {
      const variant = db
        .prepare(`SELECT id FROM item_variants WHERE id = ? AND item_id = ? AND restaurant_id = ? AND active = 1`)
        .get(item.variantId, item.itemId, restaurantId);
      if (!variant) throw badRequest(`Invalid variant for item: ${item.itemId}`);
    }
    if (item.modifiers?.length) {
      for (const mod of item.modifiers) {
        if (!mod.id) throw badRequest("Modifier id is required");
        const exists = db
          .prepare(
            `SELECT 1 FROM modifiers md
             JOIN modifier_groups g ON g.id = md.group_id
             JOIN item_modifier_groups img ON img.group_id = g.id
             WHERE md.id = ? AND img.item_id = ? AND md.active = 1`
          )
          .get(mod.id, item.itemId);
        if (!exists) throw badRequest(`Invalid modifier for item: ${item.itemId}`);
      }
    }
    seen.set(item.itemId + ":" + (item.variantId ?? ""), (seen.get(item.itemId + ":" + (item.variantId ?? "")) ?? 0) + item.qty);
    if ([...seen.values()].some((q) => q > 99)) throw badRequest("Item quantity cannot exceed 99");
  }
  return items.map((i) => ({
    itemId: i.itemId,
    qty: i.qty,
    variantId: i.variantId ?? null,
    modifiers: (i.modifiers ?? []).map((m) => ({ id: m.id, name: m.name ?? "" })),
    notes: (i.notes ?? "").slice(0, 300),
  }));
}

export function serializeCart(row: CartRow) {
  return {
    id: row.id,
    tableId: row.table_id,
    status: row.status,
    items: JSON.parse(row.items_json) as CartItem[],
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function expireIfNeeded(db: DB, row: CartRow): CartRow {
  if (row.status === "active" && row.expires_at <= nowIso()) {
    db.prepare(`UPDATE carts SET status = 'expired', updated_at = ? WHERE id = ?`).run(nowIso(), row.id);
    return { ...row, status: "expired" };
  }
  return row;
}

export function getActiveCart(db: DB, restaurantId: string, outletId: string, sessionId: string): CartRow | null {
  const row = db
    .prepare(
      `SELECT * FROM carts WHERE restaurant_id = ? AND outlet_id = ? AND session_id = ? AND status = 'active'
       ORDER BY updated_at DESC LIMIT 1`
    )
    .get(restaurantId, outletId, sessionId) as CartRow | undefined;
  if (!row) return null;
  const checked = expireIfNeeded(db, row);
  return checked.status === "active" ? checked : null;
}

export function saveCart(
  db: DB,
  input: {
    restaurantId: string;
    outletId: string;
    sessionId: string;
    tableId?: string | null;
    items: CartItem[];
    expiresInMinutes?: number;
  }
): CartRow {
  const items = validateItems(db, input.restaurantId, input.outletId, input.items);
  const ttl = Math.min(Math.max(Math.floor(input.expiresInMinutes ?? 240), 1), 1440);
  const ts = nowIso();
  const expiresAt = new Date(Date.now() + ttl * 60_000).toISOString();
  const existing = getActiveCart(db, input.restaurantId, input.outletId, input.sessionId);
  if (existing) {
    db.prepare(`UPDATE carts SET items_json = ?, table_id = COALESCE(?, table_id), expires_at = ?, updated_at = ? WHERE id = ?`).run(
      JSON.stringify(items),
      input.tableId ?? null,
      expiresAt,
      ts,
      existing.id
    );
    return db.prepare(`SELECT * FROM carts WHERE id = ?`).get(existing.id) as CartRow;
  }
  const id = newId();
  db.prepare(
    `INSERT INTO carts (id, restaurant_id, outlet_id, table_id, session_id, status, items_json, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`
  ).run(id, input.restaurantId, input.outletId, input.tableId ?? null, input.sessionId, JSON.stringify(items), expiresAt, ts, ts);
  return db.prepare(`SELECT * FROM carts WHERE id = ?`).get(id) as CartRow;
}

export function abandonCart(db: DB, restaurantId: string, outletId: string, sessionId: string): boolean {
  const res = db
    .prepare(`UPDATE carts SET status = 'abandoned', updated_at = ? WHERE restaurant_id = ? AND outlet_id = ? AND session_id = ? AND status = 'active'`)
    .run(nowIso(), restaurantId, outletId, sessionId);
  return res.changes > 0;
}

export function cartItemsForOrder(
  db: DB,
  restaurantId: string,
  outletId: string,
  sessionId: string,
  cartId: string
): CartItem[] {
  const row = db
    .prepare(`SELECT * FROM carts WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND session_id = ?`)
    .get(cartId, restaurantId, outletId, sessionId) as CartRow | undefined;
  if (!row) throw badRequest("Cart not found");
  const checked = expireIfNeeded(db, row);
  if (checked.status === "expired") throw conflict("Cart has expired. Please rebuild your cart.");
  if (checked.status !== "active") throw conflict("Cart has already been converted or closed");
  const items = JSON.parse(checked.items_json) as CartItem[];
  return validateItems(db, restaurantId, outletId, items);
}

export function markCartConverted(db: DB, restaurantId: string, outletId: string, cartId: string): void {
  db.prepare(`UPDATE carts SET status = 'converted', updated_at = ? WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND status = 'active'`).run(
    nowIso(),
    cartId,
    restaurantId,
    outletId
  );
}
