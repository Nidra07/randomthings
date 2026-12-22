import { type DB, newId, nowIso, tx } from "@/lib/db";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { nextSequence, writeAudit } from "@/lib/audit";
import { getBoolSetting, getNumberSetting, getSetting } from "@/lib/settings";
import { computeBill, formatPaise, type BillLineInput } from "@/lib/tax";
import { deductForOrderLines, restockForOrder } from "./inventory";
import { stationPrinter } from "./kitchen";
import { upsertCustomerByPhone, addLoyaltyPoints, redeemValuePaise, recordCustomerPurchase } from "./loyalty";

export type OrderRow = {
  id: string;
  restaurant_id: string;
  outlet_id: string;
  order_number: string;
  token_number: number;
  channel: string;
  source: string;
  status: string;
  table_id: string | null;
  table_session_id: string | null;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string;
  delivery_address: string | null;
  delivery_zone_id: string | null;
  delivery_fee_paise: number;
  packaging_fee_paise: number;
  subtotal_paise: number;
  discount_paise: number;
  tax_paise: number;
  round_off_paise: number;
  total_paise: number;
  coupon_code: string | null;
  notes: string | null;
  scheduled_for: string | null;
  approval_reason: string | null;
  placed_by?: string | null;
  created_by: string | null;
  placed_at: string;
  accepted_at: string | null;
  ready_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
};

export type MenuItemRow = {
  id: string;
  restaurant_id: string;
  category_id: string | null;
  name: string;
  description: string;
  price_paise: number;
  tax_rate_bps: number | null;
  hsn: string;
  kind: string;
  available: number;
  station_id: string | null;
  prep_minutes: number;
  deleted_at: string | null;
};

export type LineInput = {
  itemId?: string | null;
  name?: string;
  pricePaise?: number;
  qty: number;
  variantId?: string | null;
  modifiers?: { id?: string; name: string; pricePaise: number }[];
  notes?: string | null;
  taxRateBps?: number;
  hsn?: string;
};

export type ResolvedLine = {
  itemId: string | null;
  name: string;
  variantName: string | null;
  pricePaise: number;
  qty: number;
  taxRateBps: number;
  hsn: string;
  stationId: string | null;
  modifiers: { name: string; pricePaise: number }[];
  notes: string | null;
  grossPaise: number;
};

export function getDefaultStation(db: DB, restaurantId: string, outletId: string): string {
  const row =
    (db
      .prepare(`SELECT id FROM stations WHERE restaurant_id = ? AND outlet_id = ? AND active = 1 ORDER BY rowid ASC LIMIT 1`)
      .get(restaurantId, outletId) as { id: string } | undefined) ?? null;
  if (row) return row.id;
  const id = newId();
  db.prepare(`INSERT INTO stations (id, restaurant_id, outlet_id, name, kind) VALUES (?, ?, ?, 'Kitchen', 'kitchen')`).run(
    id,
    restaurantId,
    outletId
  );
  return id;
}

export function effectiveItem(
  db: DB,
  restaurantId: string,
  outletId: string,
  itemId: string
): {
  item: MenuItemRow;
  pricePaise: number;
  available: boolean;
  taxRateBps: number;
  stationId: string;
} {
  const item = db
    .prepare(`SELECT * FROM menu_items WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`)
    .get(itemId, restaurantId) as MenuItemRow | undefined;
  if (!item) throw notFound("Menu item not found");
  const override = db
    .prepare(`SELECT available, price_paise FROM outlet_item_overrides WHERE outlet_id = ? AND item_id = ?`)
    .get(outletId, itemId) as { available: number | null; price_paise: number | null } | undefined;
  const pricePaise = override?.price_paise ?? item.price_paise;
  const available = override?.available != null ? !!override.available : !!item.available;
  const defaultRate = getNumberSetting(db, restaurantId, outletId, "tax.default_rate_bps", 500);
  const taxRateBps = item.tax_rate_bps ?? defaultRate;
  let categoryStationId: string | null = null;
  if (!item.station_id && item.category_id) {
    const cat = db
      .prepare(`SELECT station_id FROM categories WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`)
      .get(item.category_id, restaurantId) as { station_id: string | null } | undefined;
    categoryStationId = cat?.station_id ?? null;
  }
  const stationId = item.station_id || categoryStationId || getDefaultStation(db, restaurantId, outletId);
  return { item, pricePaise, available, taxRateBps, stationId };
}

export function resolveLines(
  db: DB,
  restaurantId: string,
  outletId: string,
  lines: LineInput[],
  opts: { allowCustom?: boolean } = {}
): ResolvedLine[] {
  if (!Array.isArray(lines) || lines.length === 0) throw badRequest("Order needs at least one item");
  const defaultRate = getNumberSetting(db, restaurantId, outletId, "tax.default_rate_bps", 500);
  return lines.map((l) => {
    const qty = Math.floor(Number(l.qty));
    if (!Number.isFinite(qty) || qty <= 0 || qty > 999) throw badRequest("Item quantity must be between 1 and 999");
    if (l.itemId) {
      const eff = effectiveItem(db, restaurantId, outletId, l.itemId);
      if (!eff.available) throw badRequest(`${eff.item.name} is currently unavailable`);
      let unit = eff.pricePaise;
      let variantName: string | null = null;
      if (l.variantId) {
        const v = db
          .prepare(`SELECT * FROM item_variants WHERE id = ? AND item_id = ? AND restaurant_id = ? AND active = 1`)
          .get(l.variantId, eff.item.id, restaurantId) as { name: string; price_delta_paise: number } | undefined;
        if (!v) throw badRequest("Invalid variant");
        unit += v.price_delta_paise;
        variantName = v.name;
      }
      const mods: { name: string; pricePaise: number }[] = [];
      const selectedByGroup = new Map<string, number>();
      for (const m of l.modifiers ?? []) {
        if (m.id) {
          const row = db
            .prepare(
              `SELECT mo.name, mo.price_paise, mo.group_id FROM modifiers mo
               JOIN item_modifier_groups img ON img.group_id = mo.group_id
               WHERE mo.id = ? AND mo.restaurant_id = ? AND img.item_id = ? AND mo.active = 1`
            )
            .get(m.id, restaurantId, eff.item.id) as { name: string; price_paise: number; group_id: string } | undefined;
          if (!row) throw badRequest(`Invalid modifier for ${eff.item.name}`);
          unit += row.price_paise;
          mods.push({ name: row.name, pricePaise: row.price_paise });
          selectedByGroup.set(row.group_id, (selectedByGroup.get(row.group_id) ?? 0) + 1);
        } else {
          throw badRequest(`Modifier for ${eff.item.name} must be selected from the configured options`);
        }
      }
      const groups = db
        .prepare(
          `SELECT mg.id, mg.name, mg.min_select, mg.max_select FROM modifier_groups mg
           JOIN item_modifier_groups img ON img.group_id = mg.id
           WHERE img.item_id = ? AND mg.restaurant_id = ?`
        )
        .all(eff.item.id, restaurantId) as { id: string; name: string; min_select: number; max_select: number }[];
      for (const g of groups) {
        const chosen = selectedByGroup.get(g.id) ?? 0;
        if (chosen < g.min_select) throw badRequest(`${eff.item.name}: choose at least ${g.min_select} from ${g.name}`);
        if (chosen > g.max_select) throw badRequest(`${eff.item.name}: choose at most ${g.max_select} from ${g.name}`);
      }
      return {
        itemId: eff.item.id,
        name: eff.item.name,
        variantName,
        pricePaise: unit,
        qty,
        taxRateBps: eff.taxRateBps,
        hsn: eff.item.hsn,
        stationId: eff.stationId,
        modifiers: mods,
        notes: l.notes ? String(l.notes).slice(0, 300) : null,
        grossPaise: unit * qty,
      };
    }
    if (!opts.allowCustom) throw badRequest("Menu item is required");
    const name = (l.name || "").trim();
    const price = Math.floor(Number(l.pricePaise));
    if (!name) throw badRequest("Custom item needs a name");
    if (!Number.isFinite(price) || price < 0) throw badRequest("Custom item needs a valid price");
    const allowedRates = new Set<number>([defaultRate]);
    for (const r of db
      .prepare(`SELECT DISTINCT tax_rate_bps FROM menu_items WHERE restaurant_id = ? AND deleted_at IS NULL AND tax_rate_bps IS NOT NULL`)
      .all(restaurantId) as { tax_rate_bps: number }[]) {
      allowedRates.add(r.tax_rate_bps);
    }
    const rate = l.taxRateBps != null ? Math.floor(Number(l.taxRateBps)) : defaultRate;
    if (!Number.isFinite(rate) || !allowedRates.has(rate)) throw badRequest("Custom item tax rate is not configured for this restaurant");
    return {
      itemId: null,
      name: name.slice(0, 120),
      variantName: null,
      pricePaise: price,
      qty,
      taxRateBps: rate,
      hsn: l.hsn || "996331",
      stationId: null,
      modifiers: [],
      notes: l.notes ? String(l.notes).slice(0, 300) : null,
      grossPaise: price * qty,
    };
  });
}

export function computeOrderTotals(
  db: DB,
  restaurantId: string,
  outletId: string,
  args: { lines: ResolvedLine[]; discountPaise: number; deliveryFeePaise?: number; interState?: boolean }
) {
  const scheme = (getSetting(db, restaurantId, outletId, "tax.scheme", "regular") === "composition" ? "composition" : "regular") as
    | "regular"
    | "composition";
  const inclusive = getBoolSetting(db, restaurantId, outletId, "tax.prices_include_tax", true);
  const roundOff = getBoolSetting(db, restaurantId, outletId, "billing.round_off", true);
  const billLines: BillLineInput[] = args.lines.map((l) => ({
    pricePaise: l.pricePaise,
    qty: l.qty,
    taxRateBps: l.taxRateBps,
    hsn: l.hsn,
  }));
  if (args.deliveryFeePaise && args.deliveryFeePaise > 0) {
    billLines.push({ pricePaise: args.deliveryFeePaise, qty: 1, taxRateBps: 0, hsn: "996819" });
  }
  return computeBill(billLines, {
    discountPaise: args.discountPaise,
    interState: args.interState ?? false,
    inclusive,
    scheme,
    roundOff,
  });
}

export function validateCoupon(
  db: DB,
  restaurantId: string,
  code: string,
  subtotalPaise: number
): { id: string; code: string; discountPaise: number; maxUses: number | null; usedCount: number } {
  const coupon = db
    .prepare(`SELECT * FROM coupons WHERE restaurant_id = ? AND code = ? AND active = 1`)
    .get(restaurantId, code.trim().toUpperCase()) as
    | {
        id: string;
        code: string;
        kind: string;
        value: number;
        min_order_paise: number;
        max_discount_paise: number | null;
        max_uses: number | null;
        used_count: number;
        valid_from: string | null;
        valid_to: string | null;
      }
    | undefined;
  if (!coupon) throw badRequest("Invalid coupon code");
  const now = nowIso();
  if (coupon.valid_from && coupon.valid_from > now) throw badRequest("Coupon is not active yet");
  if (coupon.valid_to && coupon.valid_to < now) throw badRequest("Coupon has expired");
  if (coupon.max_uses != null && coupon.used_count >= coupon.max_uses) throw badRequest("Coupon usage limit reached");
  if (subtotalPaise < coupon.min_order_paise)
    throw badRequest(`Coupon needs a minimum order of ${formatPaise(coupon.min_order_paise)}`);
  let discount =
    coupon.kind === "percent"
      ? Math.floor((subtotalPaise * coupon.value) / 10000)
      : Math.min(coupon.value, subtotalPaise);
  if (coupon.max_discount_paise != null) discount = Math.min(discount, coupon.max_discount_paise);
  discount = Math.max(0, Math.min(discount, subtotalPaise));
  return { id: coupon.id, code: coupon.code, discountPaise: discount, maxUses: coupon.max_uses, usedCount: coupon.used_count };
}

export function resolveDelivery(
  db: DB,
  restaurantId: string,
  outletId: string,
  pincode: string | null | undefined
): { zoneId: string | null; feePaise: number; minOrderPaise: number; freeAbovePaise: number | null } {
  const zones = db
    .prepare(`SELECT * FROM delivery_zones WHERE restaurant_id = ? AND outlet_id = ? AND active = 1`)
    .all(restaurantId, outletId) as {
    id: string;
    name: string;
    pincodes: string;
    fee_paise: number;
    free_delivery_above_paise: number | null;
    min_order_paise: number;
  }[];
  const pin = (pincode || "").trim();
  let zone = zones.find((z) => pin && z.pincodes.split(",").map((p) => p.trim()).includes(pin));
  if (!zone && zones.length > 0 && !pin) zone = zones[0];
  if (zone) {
    return {
      zoneId: zone.id,
      feePaise: zone.fee_paise,
      minOrderPaise: zone.min_order_paise,
      freeAbovePaise: zone.free_delivery_above_paise,
    };
  }
  return {
    zoneId: null,
    feePaise: getNumberSetting(db, restaurantId, outletId, "delivery.default_fee_paise", 3000),
    minOrderPaise: getNumberSetting(db, restaurantId, outletId, "delivery.min_order_paise", 9900),
    freeAbovePaise: getNumberSetting(db, restaurantId, outletId, "delivery.free_above_paise", 49900),
  };
}

function dateKey(d = new Date()): string {
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

export function createKotsForOrder(
  db: DB,
  args: {
    restaurantId: string;
    outletId: string;
    orderId: string;
    roundId: string;
    lines: (ResolvedLine & { id: string })[];
    orderNumber: string;
    channel: string;
  }
): { kotIds: string[] } {
  const defaultStation = getDefaultStation(db, args.restaurantId, args.outletId);
  const groups = new Map<string, (ResolvedLine & { id: string })[]>();
  for (const line of args.lines) {
    const station = line.stationId || defaultStation;
    const arr = groups.get(station) ?? [];
    arr.push(line);
    groups.set(station, arr);
  }
  const kotIds: string[] = [];
  for (const [stationId, lines] of groups) {
    const seq = nextSequence(db, args.restaurantId, args.outletId, `kot:${dateKey()}`);
    const kotId = newId();
    const kotNumber = `K-${String(seq).padStart(4, "0")}`;
    db.prepare(
      `INSERT INTO kots (id, restaurant_id, outlet_id, order_id, round_id, station_id, kot_number, status, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`
    ).run(kotId, args.restaurantId, args.outletId, args.orderId, args.roundId, stationId, kotNumber, null, nowIso());
    for (const l of lines) {
      db.prepare(
        `INSERT INTO kot_lines (id, restaurant_id, kot_id, order_line_id, item_name, qty, modifiers_json, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(newId(), args.restaurantId, kotId, l.id, l.variantName ? `${l.name} (${l.variantName})` : l.name, l.qty, JSON.stringify(l.modifiers), l.notes);
    }
    const printer = stationPrinter(db, args.restaurantId, args.outletId, stationId);
    const payload = JSON.stringify({
      type: "KOT",
      kotNumber,
      orderNumber: args.orderNumber,
      channel: args.channel,
      stationId,
      printerId: printer?.id ?? null,
      printerName: printer?.name ?? "kitchen",
      paperWidthMm: printer?.paper_width_mm ?? null,
      lines: lines.map((l) => ({ name: l.name, variant: l.variantName, qty: l.qty, modifiers: l.modifiers, notes: l.notes })),
    });
    db.prepare(
      `INSERT INTO print_jobs (id, restaurant_id, outlet_id, kot_id, printer_name, printer_id, payload, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
    ).run(newId(), args.restaurantId, args.outletId, kotId, printer?.name ?? "kitchen", printer?.id ?? null, payload, nowIso());
    kotIds.push(kotId);
  }
  return { kotIds };
}

export type CreateOrderInput = {
  channel: "dine_in" | "takeaway" | "delivery";
  source?: "pos" | "qr" | "storefront" | "phone";
  tableId?: string | null;
  tableSessionId?: string | null;
  customerId?: string | null;
  customerName?: string;
  customerPhone?: string;
  lines: LineInput[];
  discountPaise?: number;
  couponCode?: string | null;
  redeemPoints?: number;
  notes?: string | null;
  deliveryAddress?: string | null;
  deliveryPincode?: string | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  scheduledFor?: string | null;
  idempotencyKey?: string | null;
  createdBy?: string | null;
  allowCustomLines?: boolean;
  gpsOk?: boolean;
  staffPlaced?: boolean;
};

export function openTableSession(
  db: DB,
  restaurantId: string,
  outletId: string,
  tableId: string,
  guestCount: number,
  userId?: string | null
): { id: string } {
  const table = db
    .prepare(`SELECT * FROM dining_tables WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL`)
    .get(tableId, restaurantId, outletId) as { id: string; status: string } | undefined;
  if (!table) throw notFound("Table not found");
  const existing = db
    .prepare(`SELECT id FROM table_sessions WHERE table_id = ? AND restaurant_id = ? AND status = 'open' ORDER BY opened_at DESC LIMIT 1`)
    .get(tableId, restaurantId) as { id: string } | undefined;
  if (existing) return existing;
  const id = newId();
  db.prepare(
    `INSERT INTO table_sessions (id, restaurant_id, outlet_id, table_id, status, guest_count, opened_at, opened_by) VALUES (?, ?, ?, ?, 'open', ?, ?, ?)`
  ).run(id, restaurantId, outletId, tableId, Math.max(1, Math.floor(guestCount || 2)), nowIso(), userId ?? null);
  db.prepare(`UPDATE dining_tables SET status = 'occupied', updated_at = ? WHERE id = ?`).run(nowIso(), tableId);
  return { id };
}

export function createOrder(db: DB, restaurantId: string, outletId: string, input: CreateOrderInput) {
  if (!["dine_in", "takeaway", "delivery"].includes(input.channel)) throw badRequest("Invalid order channel");
  if (input.idempotencyKey) {
    const existing = db
      .prepare(`SELECT id FROM orders WHERE restaurant_id = ? AND outlet_id = ? AND idempotency_key = ?`)
      .get(restaurantId, outletId, input.idempotencyKey) as { id: string } | undefined;
    if (existing) return getOrderDetail(db, restaurantId, existing.id);
  }

  return tx(db, () => {
    const resolved = resolveLines(db, restaurantId, outletId, input.lines, {
      allowCustom: input.allowCustomLines ?? false,
    });
    const subtotal = resolved.reduce((a, l) => a + l.grossPaise, 0);

    let tableId: string | null = input.tableId ?? null;
    let tableSessionId: string | null = input.tableSessionId ?? null;
    if (input.channel === "dine_in") {
      if (!tableId && tableSessionId) {
        const s = db.prepare(`SELECT table_id FROM table_sessions WHERE id = ? AND restaurant_id = ?`).get(tableSessionId, restaurantId) as
          | { table_id: string }
          | undefined;
        if (!s) throw notFound("Table session not found");
        tableId = s.table_id;
      }
      if (tableId) {
        if (!tableSessionId) {
          tableSessionId = openTableSession(db, restaurantId, outletId, tableId, 2, input.createdBy).id;
        } else {
          db.prepare(`UPDATE dining_tables SET status = 'occupied', updated_at = ? WHERE id = ? AND restaurant_id = ?`).run(
            nowIso(),
            tableId,
            restaurantId
          );
        }
      }
    }

    let deliveryFee = 0;
    let deliveryZoneId: string | null = null;
    if (input.channel === "delivery") {
      if (!input.deliveryAddress && input.source !== "pos") throw badRequest("Delivery address is required");
      const zone = resolveDelivery(db, restaurantId, outletId, input.deliveryPincode);
      if (zone.minOrderPaise > 0 && subtotal < zone.minOrderPaise) {
        throw badRequest(`Minimum order for delivery is ${formatPaise(zone.minOrderPaise)}`);
      }
      deliveryFee =
        zone.freeAbovePaise != null && subtotal >= zone.freeAbovePaise ? 0 : zone.feePaise;
      deliveryZoneId = zone.zoneId;
    }

    let discount = Math.max(0, Math.floor(input.discountPaise ?? 0));
    if (input.couponCode) {
      const coupon = validateCoupon(db, restaurantId, input.couponCode, subtotal);
      discount += coupon.discountPaise;
      const claimed = db
        .prepare(`UPDATE coupons SET used_count = used_count + 1 WHERE id = ? AND restaurant_id = ? AND active = 1 AND (max_uses IS NULL OR used_count < max_uses)`)
        .run(coupon.id, restaurantId);
      if (claimed.changes === 0) throw badRequest("Coupon usage limit reached");
    }

    let customerId: string | null = input.customerId ?? null;
    if (!customerId && input.customerPhone) {
      try {
        customerId = upsertCustomerByPhone(db, restaurantId, {
          phone: input.customerPhone,
          name: input.customerName,
        }).id;
      } catch {
        customerId = null;
      }
    }

    let redeemedPoints = 0;
    if (input.redeemPoints && input.redeemPoints > 0 && customerId) {
      const customer = db
        .prepare(`SELECT points FROM customers WHERE id = ? AND restaurant_id = ?`)
        .get(customerId, restaurantId) as { points: number } | undefined;
      if (!customer) throw badRequest("Customer not found for points redemption");
      redeemedPoints = Math.min(Math.floor(input.redeemPoints), customer.points);
      const value = redeemValuePaise(db, restaurantId, outletId, redeemedPoints);
      discount += value;
    }
    discount = Math.min(discount, subtotal);

    const scheme = getSetting(db, restaurantId, outletId, "tax.scheme", "regular");
    const totals = computeOrderTotals(db, restaurantId, outletId, {
      lines: resolved,
      discountPaise: discount,
      deliveryFeePaise: deliveryFee,
      interState: false,
    });

    let status = "placed";
    let approvalReason: string | null = null;
    const isSelfOrder = input.source === "qr" || input.source === "storefront";
    if (isSelfOrder) {
      if (!getBoolSetting(db, restaurantId, outletId, "orders.auto_accept_qr", true)) {
        status = "pending_approval";
        approvalReason = "Awaiting staff confirmation";
      }
      if (input.channel === "dine_in" && getBoolSetting(db, restaurantId, outletId, "gps.guard_enabled", false) && input.gpsOk === false) {
        status = "pending_approval";
        approvalReason = "Location unavailable or outside radius - waiting for staff approval";
      }
    }

    const orderId = newId();
    const ts = nowIso();
    const seq = nextSequence(db, restaurantId, outletId, `order:${dateKey()}`);
    const orderNumber = `ORD-${dateKey()}-${String(seq).padStart(3, "0")}`;
    const tokenNumber =
      input.channel === "dine_in" ? 0 : nextSequence(db, restaurantId, outletId, `token:${dateKey()}`);

    const couponId = input.couponCode
      ? (
          db
            .prepare(`SELECT id FROM coupons WHERE restaurant_id = ? AND code = ?`)
            .get(restaurantId, input.couponCode.trim().toUpperCase()) as { id: string } | undefined
        )?.id ?? null
      : null;

    db.prepare(
      `INSERT INTO orders (id, restaurant_id, outlet_id, order_number, token_number, channel, source, status,
        table_id, table_session_id, customer_id, customer_name, customer_phone,
        delivery_address, delivery_lat, delivery_lng, delivery_zone_id, delivery_fee_paise, packaging_fee_paise,
        subtotal_paise, discount_paise, tax_paise, round_off_paise, total_paise, coupon_code, notes, scheduled_for,
        idempotency_key, approval_reason, placed_at, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      orderId,
      restaurantId,
      outletId,
      orderNumber,
      tokenNumber,
      input.channel,
      input.source || "pos",
      status,
      tableId,
      tableSessionId,
      customerId,
      (input.customerName || "").trim(),
      (input.customerPhone || "").trim(),
      input.deliveryAddress ?? null,
      input.deliveryLat ?? null,
      input.deliveryLng ?? null,
      deliveryZoneId,
      deliveryFee,
      subtotal,
      discount,
      totals.taxPaise,
      totals.roundOffPaise,
      totals.totalPaise,
      input.couponCode ? input.couponCode.trim().toUpperCase() : null,
      input.notes ?? null,
      input.scheduledFor ?? null,
      input.idempotencyKey ?? null,
      approvalReason,
      ts,
      input.createdBy ?? null,
      ts,
      ts
    );

    const roundId = newId();
    db.prepare(
      `INSERT INTO order_rounds (id, restaurant_id, order_id, round_number, created_at, created_by) VALUES (?, ?, ?, 1, ?, ?)`
    ).run(roundId, restaurantId, orderId, ts, input.createdBy ?? null);

    const storedLines: (ResolvedLine & { id: string })[] = [];
    for (const l of resolved) {
      const lineId = newId();
      db.prepare(
        `INSERT INTO order_lines (id, restaurant_id, order_id, round_id, item_id, name, variant_name, price_paise, qty,
          tax_rate_bps, hsn, modifiers_json, notes, gross_paise, line_total_paise, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'placed', ?)`
      ).run(
        lineId,
        restaurantId,
        orderId,
        roundId,
        l.itemId,
        l.name,
        l.variantName,
        l.pricePaise,
        l.qty,
        l.taxRateBps,
        l.hsn,
        JSON.stringify(l.modifiers),
        l.notes,
        l.grossPaise,
        l.grossPaise,
        ts
      );
      storedLines.push({ ...l, id: lineId });
    }

    createKotsForOrder(db, {
      restaurantId,
      outletId,
      orderId,
      roundId,
      lines: storedLines,
      orderNumber,
      channel: input.channel,
    });

    if (couponId) {
      db.prepare(
        `INSERT INTO coupon_redemptions (id, coupon_id, restaurant_id, order_id, customer_id, discount_paise, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(newId(), couponId, restaurantId, orderId, customerId, discount, ts);
    }

    if (redeemedPoints > 0 && customerId) {
      addLoyaltyPoints(
        db,
        {
          restaurantId,
          customerId,
          deltaPoints: -redeemedPoints,
          reason: "redemption",
          refType: "order",
          refId: orderId,
          note: `Redeemed ${redeemedPoints} points`,
          createdBy: input.createdBy,
        },
        { withinTx: true }
      );
      addOrderEvent(db, restaurantId, orderId, "loyalty.redeemed", { points: redeemedPoints }, input.createdBy);
    }

    deductForOrderLines(db, {
      restaurantId,
      outletId,
      orderId,
      lines: storedLines.map((l) => ({ item_id: l.itemId, qty: l.qty })),
      userId: input.createdBy,
    });

    addOrderEvent(db, restaurantId, orderId, "order.placed", { status, totalPaise: totals.totalPaise }, input.createdBy);
    writeAudit(db, {
      restaurantId,
      outletId,
      actorUserId: input.createdBy,
      action: "order.created",
      entityType: "order",
      entityId: orderId,
      after: { orderNumber, channel: input.channel, totalPaise: totals.totalPaise, discountPaise: discount },
    });

    return getOrderDetail(db, restaurantId, orderId);
  });
}

export function addOrderEvent(
  db: DB,
  restaurantId: string,
  orderId: string,
  type: string,
  data: unknown,
  actorUserId?: string | null
): void {
  db.prepare(
    `INSERT INTO order_events (id, restaurant_id, order_id, type, data_json, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(newId(), restaurantId, orderId, type, JSON.stringify(data ?? {}), actorUserId ?? null, nowIso());
}

export function getOrderDetail(db: DB, restaurantId: string, orderId: string) {
  const order = db
    .prepare(
      `SELECT o.*, t.name AS table_name, s.status AS session_status, c.points AS customer_points, c.tier AS customer_tier
       FROM orders o
       LEFT JOIN dining_tables t ON t.id = o.table_id
       LEFT JOIN table_sessions s ON s.id = o.table_session_id
       LEFT JOIN customers c ON c.id = o.customer_id
       WHERE o.id = ? AND o.restaurant_id = ? AND o.deleted_at IS NULL`
    )
    .get(orderId, restaurantId) as (OrderRow & { table_name: string | null; customer_points: number | null; customer_tier: string | null }) | undefined;
  if (!order) throw notFound("Order not found");
  const lines = db.prepare(`SELECT * FROM order_lines WHERE order_id = ? AND restaurant_id = ? ORDER BY created_at ASC`).all(orderId, restaurantId);
  const kots = db.prepare(`SELECT * FROM kots WHERE order_id = ? AND restaurant_id = ? ORDER BY created_at ASC`).all(orderId, restaurantId);
  const kotLines = db
    .prepare(
      `SELECT kl.* FROM kot_lines kl JOIN kots k ON k.id = kl.kot_id WHERE k.order_id = ? AND kl.restaurant_id = ?`
    )
    .all(orderId, restaurantId);
  const events = db.prepare(`SELECT * FROM order_events WHERE order_id = ? AND restaurant_id = ? ORDER BY created_at ASC`).all(orderId, restaurantId);
  const bills = db.prepare(`SELECT * FROM bills WHERE order_id = ? AND restaurant_id = ? ORDER BY created_at DESC`).all(orderId, restaurantId);
  const delivery = db.prepare(`SELECT * FROM deliveries WHERE order_id = ? AND restaurant_id = ? ORDER BY assigned_at DESC LIMIT 1`).get(orderId, restaurantId) ?? null;
  return { ...order, lines, kots, kot_lines: kotLines, events, bills, delivery };
}

const TRANSITIONS: Record<string, string[]> = {
  pending_approval: ["accepted", "rejected", "cancelled", "placed"],
  placed: ["accepted", "preparing", "cancelled", "rejected"],
  accepted: ["preparing", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["served", "completed", "cancelled"],
  served: ["completed"],
  completed: [],
  cancelled: [],
  rejected: [],
};

export function setOrderStatus(
  db: DB,
  restaurantId: string,
  outletId: string,
  orderId: string,
  nextStatus: string,
  opts: { userId?: string | null; role?: string; reason?: string | null } = {}
) {
  return tx(db, () => {
    const order = db
      .prepare(`SELECT * FROM orders WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL`)
      .get(orderId, restaurantId, outletId) as OrderRow | undefined;
    if (!order) throw notFound("Order not found");
    if (order.status === nextStatus) return getOrderDetail(db, restaurantId, orderId);
    const allowed = TRANSITIONS[order.status] ?? [];
    if (!allowed.includes(nextStatus)) {
      throw conflict(`Cannot move order from ${order.status} to ${nextStatus}`);
    }
    const ts = nowIso();
    const sets: string[] = ["status = ?", "updated_at = ?"];
    const vals: (string | null)[] = [nextStatus, ts];
    if (nextStatus === "accepted") sets.push("accepted_at = ?"), vals.push(ts);
    if (nextStatus === "ready") sets.push("ready_at = ?"), vals.push(ts);
    if (nextStatus === "completed") sets.push("completed_at = ?"), vals.push(ts);
    if (nextStatus === "cancelled" || nextStatus === "rejected") {
      sets.push("cancelled_at = ?", "cancel_reason = ?");
      vals.push(ts, opts.reason ?? (nextStatus === "rejected" ? "Rejected by staff" : "Cancelled"));
    }
    db.prepare(`UPDATE orders SET ${sets.join(", ")} WHERE id = ? AND restaurant_id = ?`).run(...vals, orderId, restaurantId);
    addOrderEvent(db, restaurantId, orderId, `order.${nextStatus}`, { reason: opts.reason ?? null }, opts.userId);

    if (nextStatus === "preparing") {
      db.prepare(`UPDATE kots SET status = 'preparing', started_at = COALESCE(started_at, ?) WHERE order_id = ? AND restaurant_id = ? AND status = 'queued'`).run(ts, orderId, restaurantId);
    }
    if (nextStatus === "ready") {
      db.prepare(`UPDATE kots SET status = 'ready', ready_at = COALESCE(ready_at, ?), started_at = COALESCE(started_at, ?) WHERE order_id = ? AND restaurant_id = ? AND status IN ('queued','preparing')`).run(ts, ts, orderId, restaurantId);
    }
    if (nextStatus === "completed" || nextStatus === "cancelled" || nextStatus === "rejected") {
      db.prepare(`UPDATE kots SET status = 'done', done_at = COALESCE(done_at, ?) WHERE order_id = ? AND restaurant_id = ? AND status IN ('queued','preparing','ready')`).run(ts, orderId, restaurantId);
    }
    if (nextStatus === "cancelled" || nextStatus === "rejected") {
      restockForOrder(db, { restaurantId, outletId, orderId, userId: opts.userId });
      // refund redeemed points
      const redeemed = db
        .prepare(`SELECT data_json FROM order_events WHERE order_id = ? AND restaurant_id = ? AND type = 'loyalty.redeemed'`)
        .all(orderId, restaurantId) as { data_json: string }[];
      const totalRedeemed = redeemed.reduce((a, r) => a + (JSON.parse(r.data_json).points || 0), 0);
      if (totalRedeemed > 0 && order.customer_id) {
        addLoyaltyPoints(
          db,
          {
            restaurantId,
            customerId: order.customer_id,
            deltaPoints: totalRedeemed,
            reason: "adjustment",
            refType: "order",
            refId: orderId,
            note: "Order cancelled - points returned",
            createdBy: opts.userId,
          },
          { withinTx: true }
        );
      }
      db.prepare(`UPDATE order_lines SET status = 'cancelled' WHERE order_id = ? AND restaurant_id = ?`).run(orderId, restaurantId);
    }
    if (nextStatus === "completed") {
      db.prepare(`UPDATE order_lines SET status = 'served' WHERE order_id = ? AND restaurant_id = ? AND status != 'cancelled'`).run(orderId, restaurantId);
      const awarded = db
        .prepare(`SELECT 1 FROM order_events WHERE order_id = ? AND restaurant_id = ? AND type = 'loyalty.awarded' LIMIT 1`)
        .get(orderId, restaurantId);
      const latest = db.prepare(`SELECT * FROM orders WHERE id = ? AND restaurant_id = ?`).get(orderId, restaurantId) as OrderRow;
      if (!awarded && latest.customer_id) {
        const result = recordCustomerPurchase(db, {
          restaurantId,
          outletId,
          customerId: latest.customer_id,
          amountPaise: latest.total_paise,
          userId: opts.userId,
          withinTx: true,
        });
        addOrderEvent(db, restaurantId, orderId, "loyalty.awarded", result, opts.userId);
      }
      maybeCloseTableSession(db, restaurantId, outletId, order, opts.userId);
    }
    writeAudit(db, {
      restaurantId,
      outletId,
      actorUserId: opts.userId,
      actorRole: opts.role,
      action: nextStatus === "cancelled" || nextStatus === "rejected" ? "order.cancelled" : "order.status_changed",
      entityType: "order",
      entityId: orderId,
      before: { status: order.status },
      after: { status: nextStatus },
      reason: opts.reason ?? null,
    });
    return getOrderDetail(db, restaurantId, orderId);
  });
}

export function maybeCloseTableSession(
  db: DB,
  restaurantId: string,
  outletId: string,
  order: OrderRow,
  userId?: string | null
): void {
  if (!order.table_session_id) return;
  const openOrders = db
    .prepare(
      `SELECT COUNT(*) AS c FROM orders WHERE table_session_id = ? AND restaurant_id = ? AND status NOT IN ('completed','cancelled','rejected')`
    )
    .get(order.table_session_id, restaurantId) as { c: number };
  const openBills = db
    .prepare(`SELECT COUNT(*) AS c FROM bills WHERE table_session_id = ? AND restaurant_id = ? AND status IN ('unpaid')`)
    .get(order.table_session_id, restaurantId) as { c: number };
  if (openOrders.c === 0 && openBills.c === 0) {
    const session = db
      .prepare(`SELECT * FROM table_sessions WHERE id = ? AND restaurant_id = ? AND status = 'open'`)
      .get(order.table_session_id, restaurantId) as { id: string; table_id: string } | undefined;
    if (session) {
      db.prepare(`UPDATE table_sessions SET status = 'closed', closed_at = ? WHERE id = ?`).run(nowIso(), session.id);
      db.prepare(`UPDATE dining_tables SET status = 'free', updated_at = ? WHERE id = ? AND restaurant_id = ?`).run(
        nowIso(),
        session.table_id,
        restaurantId
      );
      writeAudit(db, {
        restaurantId,
        outletId,
        actorUserId: userId,
        action: "table.session_closed",
        entityType: "table",
        entityId: session.table_id,
      });
    }
  }
}

export function addOrderRound(
  db: DB,
  restaurantId: string,
  outletId: string,
  orderId: string,
  lines: LineInput[],
  userId?: string | null
) {
  return tx(db, () => {
    const order = db
      .prepare(`SELECT * FROM orders WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL`)
      .get(orderId, restaurantId, outletId) as OrderRow | undefined;
    if (!order) throw notFound("Order not found");
    if (["completed", "cancelled", "rejected"].includes(order.status)) throw conflict("Order is closed");
    const resolved = resolveLines(db, restaurantId, outletId, lines, { allowCustom: false });
    const ts = nowIso();
    const count = db.prepare(`SELECT COUNT(*) AS c FROM order_rounds WHERE order_id = ?`).get(orderId) as { c: number };
    const roundId = newId();
    db.prepare(`INSERT INTO order_rounds (id, restaurant_id, order_id, round_number, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)`).run(
      roundId,
      restaurantId,
      orderId,
      count.c + 1,
      ts,
      userId ?? null
    );
    const stored: (ResolvedLine & { id: string })[] = [];
    for (const l of resolved) {
      const lineId = newId();
      db.prepare(
        `INSERT INTO order_lines (id, restaurant_id, order_id, round_id, item_id, name, variant_name, price_paise, qty,
          tax_rate_bps, hsn, modifiers_json, notes, gross_paise, line_total_paise, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'placed', ?)`
      ).run(
        lineId,
        restaurantId,
        orderId,
        roundId,
        l.itemId,
        l.name,
        l.variantName,
        l.pricePaise,
        l.qty,
        l.taxRateBps,
        l.hsn,
        JSON.stringify(l.modifiers),
        l.notes,
        l.grossPaise,
        l.grossPaise,
        ts
      );
      stored.push({ ...l, id: lineId });
    }
    createKotsForOrder(db, { restaurantId, outletId, orderId, roundId, lines: stored, orderNumber: order.order_number, channel: order.channel });
    deductForOrderLines(db, {
      restaurantId,
      outletId,
      orderId,
      lines: stored.map((l) => ({ item_id: l.itemId, qty: l.qty })),
      userId,
    });
    recalcOrderTotals(db, restaurantId, outletId, orderId);
    addOrderEvent(db, restaurantId, orderId, "order.round_added", { round: count.c + 1, items: stored.length }, userId);
    return getOrderDetail(db, restaurantId, orderId);
  });
}

export function recalcOrderTotals(db: DB, restaurantId: string, outletId: string, orderId: string): void {
  const order = db.prepare(`SELECT * FROM orders WHERE id = ? AND restaurant_id = ?`).get(orderId, restaurantId) as OrderRow;
  const lines = db
    .prepare(`SELECT * FROM order_lines WHERE order_id = ? AND restaurant_id = ? AND status != 'cancelled'`)
    .all(orderId, restaurantId) as { price_paise: number; qty: number; tax_rate_bps: number; hsn: string }[];
  const resolved: ResolvedLine[] = lines.map((l) => ({
    itemId: null,
    name: "",
    variantName: null,
    pricePaise: l.price_paise,
    qty: l.qty,
    taxRateBps: l.tax_rate_bps,
    hsn: l.hsn,
    stationId: null,
    modifiers: [],
    notes: null,
    grossPaise: l.price_paise * l.qty,
  }));
  const subtotal = resolved.reduce((a, l) => a + l.grossPaise, 0);
  const discount = Math.min(order.discount_paise, subtotal);
  const totals = computeOrderTotals(db, restaurantId, outletId, {
    lines: resolved,
    discountPaise: discount,
    deliveryFeePaise: order.delivery_fee_paise,
  });
  db.prepare(
    `UPDATE orders SET subtotal_paise = ?, discount_paise = ?, tax_paise = ?, round_off_paise = ?, total_paise = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`
  ).run(subtotal, discount, totals.taxPaise, totals.roundOffPaise, totals.totalPaise, nowIso(), orderId, restaurantId);
}

export function updateKotStatus(
  db: DB,
  restaurantId: string,
  outletId: string,
  kotId: string,
  status: "queued" | "preparing" | "ready" | "done" | "cancelled",
  userId?: string | null
) {
  return tx(db, () => {
    const kot = db
      .prepare(`SELECT * FROM kots WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
      .get(kotId, restaurantId, outletId) as { id: string; order_id: string; status: string } | undefined;
    if (!kot) throw notFound("KOT not found");
    const ts = nowIso();
    if (status === "preparing") {
      db.prepare(`UPDATE kots SET status = 'preparing', started_at = COALESCE(started_at, ?) WHERE id = ?`).run(ts, kotId);
    } else if (status === "ready") {
      db.prepare(`UPDATE kots SET status = 'ready', started_at = COALESCE(started_at, ?), ready_at = COALESCE(ready_at, ?) WHERE id = ?`).run(ts, ts, kotId);
    } else if (status === "done") {
      db.prepare(`UPDATE kots SET status = 'done', started_at = COALESCE(started_at, ?), done_at = COALESCE(done_at, ?) WHERE id = ?`).run(ts, ts, kotId);
    } else {
      db.prepare(`UPDATE kots SET status = ? WHERE id = ?`).run(status, kotId);
    }
    const order = db.prepare(`SELECT * FROM orders WHERE id = ? AND restaurant_id = ?`).get(kot.order_id, restaurantId) as OrderRow;
    const kots = db.prepare(`SELECT status FROM kots WHERE order_id = ? AND restaurant_id = ?`).all(order.id, restaurantId) as { status: string }[];
    const statuses = kots.map((k) => k.status);
    if (["placed", "pending_approval", "accepted"].includes(order.status) && statuses.some((s) => s === "preparing" || s === "ready" || s === "done")) {
      const next = statuses.every((s) => s === "ready" || s === "done") ? "ready" : "preparing";
      try {
        setOrderStatus(db, restaurantId, outletId, order.id, next, { userId });
      } catch {
        // order may not allow this transition; ignore
      }
    } else if (order.status === "preparing" && statuses.length > 0 && statuses.every((s) => s === "ready" || s === "done")) {
      try {
        setOrderStatus(db, restaurantId, outletId, order.id, "ready", { userId });
      } catch {
        // ignore
      }
    }
    return db.prepare(`SELECT * FROM kots WHERE id = ?`).get(kotId);
  });
}
