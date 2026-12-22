import { z } from "zod";
import { newId, nowIso } from "@/lib/db";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { issueDinerToken, readDinerToken } from "@/lib/auth";
import { getBoolSetting, getNumberSetting, getSetting } from "@/lib/settings";
import { getDefaultStation, createOrder, type LineInput } from "../services/orders";
import { assertSlotCapacity, dayBounds, slotRemaining } from "../services/reservations";
import { listPublicPlans } from "../services/plans";
import { DEMO_ACCOUNTS, demoPassword } from "@/lib/demo-accounts";
import { abandonCart, cartItemsForOrder, getActiveCart, markCartConverted, saveCart, serializeCart } from "../services/carts";
import { sha256 } from "@/lib/crypto";
import type { Route, RouteContext } from "../router";
import type { DB } from "@/lib/db";

type OutletCtx = {
  restaurantId: string;
  outletId: string;
  restaurant: { id: string; name: string; slug: string; status: string; city: string; address: string; phone: string; timezone: string };
  outlet: { id: string; name: string; address: string; city: string; state_code: string; timezone: string };
};

function resolveSlug(db: DB, slug: string): OutletCtx {
  const restaurant = db
    .prepare(`SELECT id, name, slug, status, city, address, phone, timezone FROM restaurants WHERE slug = ? AND deleted_at IS NULL`)
    .get(slug) as OutletCtx["restaurant"] | undefined;
  if (!restaurant) throw notFound("Restaurant not found");
  if (restaurant.status === "suspended") throw badRequest("This restaurant is not accepting orders right now");
  const outlet = db
    .prepare(`SELECT id, name, address, city, state_code, timezone FROM outlets WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY is_default DESC LIMIT 1`)
    .get(restaurant.id) as OutletCtx["outlet"] | undefined;
  if (!outlet) throw notFound("Outlet not found");
  return { restaurantId: restaurant.id, outletId: outlet.id, restaurant, outlet };
}

function limitPublic(c: RouteContext, key: string, max: number, windowMs = 60_000): void {
  if (!rateLimit(c.db, `public:${key}`, max, windowMs)) throw conflict("Too many requests. Try again later.");
}

function tableFromToken(db: DB, restaurantId: string, outletId: string, token?: string | null) {
  if (!token) return null;
  const table = db
    .prepare(`SELECT id, name, capacity FROM dining_tables WHERE qr_token = ? AND restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL AND status != 'inactive'`)
    .get(token, restaurantId, outletId) as { id: string; name: string; capacity: number } | undefined;
  return table ?? null;
}

function publicMenu(db: DB, restaurantId: string, outletId: string) {
  const categories = db
    .prepare(`SELECT id, name, sort_order FROM categories WHERE restaurant_id = ? AND deleted_at IS NULL AND active = 1 ORDER BY sort_order ASC, name ASC`)
    .all(restaurantId);
  const items = db
    .prepare(
      `SELECT i.id, i.category_id, i.name, i.description, i.kind, i.is_combo, i.image_url,
              COALESCE(ov.price_paise, i.price_paise) AS price_paise,
              COALESCE(ov.available, i.available) AS available,
              i.tax_rate_bps, i.prep_minutes
       FROM menu_items i LEFT JOIN outlet_item_overrides ov ON ov.item_id = i.id AND ov.outlet_id = ?
       WHERE i.restaurant_id = ? AND i.deleted_at IS NULL AND COALESCE(ov.available, i.available) = 1
       ORDER BY i.sort_order ASC, i.name ASC`
    )
    .all(outletId, restaurantId);
  const variants = db.prepare(`SELECT id, item_id, name, price_delta_paise FROM item_variants WHERE restaurant_id = ? AND active = 1`).all(restaurantId);
  const groups = db.prepare(`SELECT id, name, min_select, max_select FROM modifier_groups WHERE restaurant_id = ?`).all(restaurantId) as {
    id: string;
    name: string;
    min_select: number;
    max_select: number;
  }[];
  const modifiers = db.prepare(`SELECT id, group_id, name, price_paise FROM modifiers WHERE restaurant_id = ? AND active = 1`).all(restaurantId) as {
    id: string;
    group_id: string;
    name: string;
    price_paise: number;
  }[];
  const itemGroups = db
    .prepare(`SELECT img.item_id, img.group_id FROM item_modifier_groups img JOIN menu_items i ON i.id = img.item_id WHERE i.restaurant_id = ?`)
    .all(restaurantId);
  return {
    categories,
    items,
    modifier_groups: groups.map((g) => ({ ...g, modifiers: modifiers.filter((m) => m.group_id === g.id) })),
    item_modifier_groups: itemGroups,
    variants,
  };
}

function dinerOutlet(c: RouteContext): OutletCtx & { tableId: string | null } {
  const token = (c.req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const payload = readDinerToken(token);
  const outlet = c.db
    .prepare(
      `SELECT o.id AS outlet_id, o.restaurant_id, o.name, o.address, o.city, o.state_code, o.timezone,
              r.name AS restaurant_name, r.slug, r.status, r.phone, r.timezone AS restaurant_timezone
       FROM outlets o JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.id = ? AND o.deleted_at IS NULL AND r.deleted_at IS NULL`
    )
    .get(payload.outletId) as
    | {
        outlet_id: string;
        restaurant_id: string;
        name: string;
        address: string;
        city: string;
        state_code: string;
        timezone: string;
        restaurant_name: string;
        slug: string;
        status: string;
        phone: string;
        restaurant_timezone: string;
      }
    | undefined;
  if (!outlet) throw notFound("Restaurant not found");
  if (outlet.status === "suspended") throw badRequest("This restaurant is not accepting orders right now");
  return {
    restaurantId: outlet.restaurant_id,
    outletId: outlet.outlet_id,
    restaurant: {
      id: outlet.restaurant_id,
      name: outlet.restaurant_name,
      slug: outlet.slug,
      status: outlet.status,
      city: outlet.city,
      address: outlet.address,
      phone: outlet.phone,
      timezone: outlet.timezone || outlet.restaurant_timezone,
    },
    outlet: { id: outlet.outlet_id, name: outlet.name, address: outlet.address, city: outlet.city, state_code: outlet.state_code, timezone: outlet.timezone },
    tableId: payload.tableId ?? null,
  };
}

function publicOrderView(db: DB, restaurantId: string, orderId: string) {
  const order = db
    .prepare(
      `SELECT o.id, o.order_number, o.token_number, o.channel, o.status, o.table_id, o.customer_name, o.customer_phone,
              o.delivery_address, o.delivery_fee_paise, o.subtotal_paise, o.discount_paise, o.tax_paise, o.round_off_paise,
              o.total_paise, o.notes, o.placed_at, o.ready_at, o.completed_at, o.cancelled_at, o.cancel_reason, o.approval_reason,
              t.name AS table_name
       FROM orders o LEFT JOIN dining_tables t ON t.id = o.table_id
       WHERE o.id = ? AND o.restaurant_id = ? AND o.deleted_at IS NULL`
    )
    .get(orderId, restaurantId) as Record<string, unknown> | undefined;
  if (!order) throw notFound("Order not found");
  const lines = db
    .prepare(`SELECT id, name, variant_name, price_paise, qty, modifiers_json, notes, line_total_paise, status FROM order_lines WHERE order_id = ? AND status != 'cancelled'`)
    .all(orderId);
  const kots = db.prepare(`SELECT status, created_at FROM kots WHERE order_id = ? ORDER BY created_at ASC`).all(orderId);
  const events = db.prepare(`SELECT type, created_at FROM order_events WHERE order_id = ? ORDER BY created_at ASC`).all(orderId);
  return { ...order, lines, kots, events };
}

export const publicRoutes: Route[] = [
  {
    method: "GET",
    path: "/public/r/:slug",
    auth: "public",
    handler: async (c) => {
      const ctx = resolveSlug(c.db, c.params.slug);
      const table = tableFromToken(c.db, ctx.restaurantId, ctx.outletId, c.query.get("table"));
      const menu = publicMenu(c.db, ctx.restaurantId, ctx.outletId);
      const slots = c.db
        .prepare(`SELECT id, name, start_time, end_time, capacity FROM slots WHERE restaurant_id = ? AND outlet_id = ? AND active = 1 ORDER BY start_time`)
        .all(ctx.restaurantId, ctx.outletId);
      const zones = c.db
        .prepare(`SELECT pincodes, fee_paise, free_delivery_above_paise, min_order_paise FROM delivery_zones WHERE restaurant_id = ? AND outlet_id = ? AND active = 1`)
        .all(ctx.restaurantId, ctx.outletId);
      return {
        restaurant: {
          name: ctx.restaurant.name,
          slug: ctx.restaurant.slug,
          city: ctx.restaurant.city,
          address: ctx.restaurant.address,
          phone: ctx.restaurant.phone,
          tagline: getSetting(c.db, ctx.restaurantId, ctx.outletId, "storefront.tagline", ""),
          bannerUrl: getSetting(c.db, ctx.restaurantId, ctx.outletId, "storefront.banner_url", ""),
        },
        outlet: { id: ctx.outlet.id, name: ctx.outlet.name },
        table,
        menu,
        slots,
        delivery: {
          default_fee_paise: getNumberSetting(c.db, ctx.restaurantId, ctx.outletId, "delivery.default_fee_paise", 3000),
          free_above_paise: getNumberSetting(c.db, ctx.restaurantId, ctx.outletId, "delivery.free_above_paise", 49900),
          min_order_paise: getNumberSetting(c.db, ctx.restaurantId, ctx.outletId, "delivery.min_order_paise", 9900),
          zones,
        },
        loyalty: {
          enabled: getBoolSetting(c.db, ctx.restaurantId, ctx.outletId, "loyalty.enabled", true),
          redeem_paise_per_point: getNumberSetting(c.db, ctx.restaurantId, ctx.outletId, "loyalty.redeem_paise_per_point", 100),
        },
        gps_guard: {
          enabled: getBoolSetting(c.db, ctx.restaurantId, ctx.outletId, "gps.guard_enabled", false),
          radius_m: getNumberSetting(c.db, ctx.restaurantId, ctx.outletId, "gps.radius_m", 150),
        },
      };
    },
  },
  {
    method: "POST",
    path: "/public/r/:slug/session",
    auth: "public",
    handler: async (c) => {
      limitPublic(c, `session:${clientIp(c.req)}`, 60);
      const ctx = resolveSlug(c.db, c.params.slug);
      const body = z.object({ tableToken: z.string().optional().nullable() }).parse(c.body ?? {});
      const table = tableFromToken(c.db, ctx.restaurantId, ctx.outletId, body.tableToken);
      const token = issueDinerToken(ctx.outletId, table?.id ?? null);
      if (table) {
        const settingsTable = c.db.prepare(`SELECT name FROM dining_tables WHERE id = ?`).get(table.id);
        return { token, table: settingsTable, outletId: ctx.outletId };
      }
      return { token, table: null, outletId: ctx.outletId };
    },
  },
  {
    method: "GET",
    path: "/public/cart",
    auth: "public",
    handler: async (c) => {
      const diner = dinerOutlet(c);
      const token = (c.req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
      const row = getActiveCart(c.db, diner.restaurantId, diner.outletId, sha256(token));
      return { cart: row ? serializeCart(row) : null };
    },
  },
  {
    method: "PUT",
    path: "/public/cart",
    auth: "public",
    handler: async (c) => {
      limitPublic(c, `cart:${clientIp(c.req)}`, 60);
      const diner = dinerOutlet(c);
      const token = (c.req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
      const body = z
        .object({
          items: z
            .array(
              z.object({
                itemId: z.string().min(1),
                qty: z.number().int().min(1).max(99),
                variantId: z.string().nullable().optional(),
                modifiers: z.array(z.object({ id: z.string(), name: z.string().optional() })).max(20).optional(),
                notes: z.string().max(300).optional(),
              })
            )
            .min(1)
            .max(50),
          expiresInMinutes: z.number().int().min(1).max(1440).optional(),
        })
        .parse(c.body);
      const row = saveCart(c.db, {
        restaurantId: diner.restaurantId,
        outletId: diner.outletId,
        sessionId: sha256(token),
        tableId: diner.tableId,
        items: body.items,
        expiresInMinutes: body.expiresInMinutes,
      });
      return { cart: serializeCart(row) };
    },
  },
  {
    method: "DELETE",
    path: "/public/cart",
    auth: "public",
    handler: async (c) => {
      limitPublic(c, `cart:${clientIp(c.req)}`, 60);
      const diner = dinerOutlet(c);
      const token = (c.req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
      return { cleared: abandonCart(c.db, diner.restaurantId, diner.outletId, sha256(token)) };
    },
  },
  {
    method: "POST",
    path: "/public/orders",
    auth: "public",
    handler: async (c) => {
      limitPublic(c, `order:${clientIp(c.req)}`, 30);
      const diner = dinerOutlet(c);
      const body = z
        .object({
          channel: z.enum(["dine_in", "takeaway", "delivery"]),
          cartId: z.string().optional(),
          lines: z.array(
            z.object({
              itemId: z.string(),
              qty: z.number().int().min(1).max(99),
              variantId: z.string().nullable().optional(),
              modifiers: z.array(z.object({ id: z.string() })).optional(),
              notes: z.string().max(300).optional(),
            })
          ).max(50).optional().default([]),
          customerName: z.string().max(100).optional(),
          customerPhone: z.string().max(15).optional(),
          notes: z.string().max(500).optional(),
          deliveryAddress: z.string().max(500).optional(),
          deliveryPincode: z.string().max(10).optional(),
          couponCode: z.string().max(40).optional(),
          redeemPoints: z.number().int().min(0).max(1_000_000).optional(),
          gpsOk: z.boolean().optional(),
          idempotencyKey: z.string().max(80).optional(),
          scheduledFor: z.string().max(40).optional(),
        })
        .parse(c.body);
      if (body.channel === "dine_in" && !diner.tableId) throw badRequest("Scan the table QR code to order dine-in");
      if (body.channel === "delivery") {
        if (!body.deliveryAddress || !body.customerPhone) throw badRequest("Delivery needs an address and phone number");
      }
      if (!body.customerPhone || !/^\d{10}$/.test(body.customerPhone)) throw badRequest("Enter a valid 10-digit mobile number");
      const token = (c.req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
      const lines = body.cartId
        ? cartItemsForOrder(c.db, diner.restaurantId, diner.outletId, sha256(token), body.cartId)
        : body.lines;
      if (!lines.length) throw badRequest("Add at least one item to the cart");
      // Check price tampering: only menu item ids are accepted; prices come from the database.
      const order = createOrder(c.db, diner.restaurantId, diner.outletId, {
        channel: body.channel,
        source: "qr",
        tableId: body.channel === "dine_in" ? diner.tableId : null,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        lines: lines as LineInput[],
        couponCode: body.couponCode || null,
        redeemPoints: body.redeemPoints,
        notes: body.notes,
        deliveryAddress: body.deliveryAddress,
        deliveryPincode: body.deliveryPincode,
        gpsOk: body.gpsOk,
        scheduledFor: body.scheduledFor,
        idempotencyKey: body.idempotencyKey || c.req.headers.get("idempotency-key") || undefined,
        allowCustomLines: false,
      });
      if (body.cartId) markCartConverted(c.db, diner.restaurantId, diner.outletId, body.cartId);
      writeAudit(c.db, {
        restaurantId: diner.restaurantId,
        outletId: diner.outletId,
        action: "public.order_placed",
        entityType: "order",
        entityId: order.id,
        after: { channel: body.channel, source: "qr", totalPaise: (order as { total_paise?: number }).total_paise ?? null },
      });
      return publicOrderView(c.db, diner.restaurantId, order.id);
    },
  },
  {
    method: "GET",
    path: "/public/orders/:id",
    auth: "public",
    handler: async (c) => {
      const diner = dinerOutlet(c);
      return publicOrderView(c.db, diner.restaurantId, c.params.id);
    },
  },
  {
    method: "POST",
    path: "/public/assistance",
    auth: "public",
    handler: async (c) => {
      limitPublic(c, `assistance:${clientIp(c.req)}`, 30);
      const diner = dinerOutlet(c);
      const body = z.object({ type: z.enum(["waiter", "water", "bill", "other"]).optional().default("waiter"), note: z.string().max(300).optional() }).parse(c.body ?? {});
      if (!diner.tableId) throw badRequest("Table QR required");
      const session = c.db
        .prepare(`SELECT id FROM table_sessions WHERE table_id = ? AND restaurant_id = ? AND status = 'open' ORDER BY opened_at DESC LIMIT 1`)
        .get(diner.tableId, diner.restaurantId) as { id: string } | undefined;
      const id = newId();
      c.db
        .prepare(`INSERT INTO assistance_requests (id, restaurant_id, outlet_id, table_id, table_session_id, type, note, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`)
        .run(id, diner.restaurantId, diner.outletId, diner.tableId, session?.id ?? null, body.type, body.note ?? null, nowIso());
      return { id, status: "open" };
    },
  },
  {
    method: "POST",
    path: "/public/feedback",
    auth: "public",
    handler: async (c) => {
      limitPublic(c, `feedback:${clientIp(c.req)}`, 20);
      const body = z
        .object({
          slug: z.string(),
          orderId: z.string().optional().nullable(),
          customerName: z.string().max(100).optional(),
          phone: z.string().max(20).optional(),
          rating: z.number().int().min(1).max(5),
          comment: z.string().max(1000).optional(),
        })
        .parse(c.body);
      const ctx = resolveSlug(c.db, body.slug);
      const id = newId();
      c.db
        .prepare(`INSERT INTO feedback (id, restaurant_id, outlet_id, order_id, customer_name, phone, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, ctx.restaurantId, ctx.outletId, body.orderId ?? null, body.customerName ?? null, body.phone ?? null, body.rating, body.comment ?? null, nowIso());
      return { ok: true, id };
    },
  },
  {
    method: "POST",
    path: "/public/leads",
    auth: "public",
    handler: async (c) => {
      limitPublic(c, `leads:${clientIp(c.req)}`, 20);
      const body = z.object({ slug: z.string(), name: z.string().min(1).max(100), phone: z.string().max(20), note: z.string().max(500).optional(), source: z.string().max(40).optional() }).parse(c.body);
      const ctx = resolveSlug(c.db, body.slug);
      const id = newId();
      c.db
        .prepare(`INSERT INTO leads (id, restaurant_id, outlet_id, name, phone, source, status, note, created_at) VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?)`)
        .run(id, ctx.restaurantId, ctx.outletId, body.name.trim(), body.phone.trim(), body.source || "storefront", body.note ?? null, nowIso());
      return { ok: true, id };
    },
  },
  {
    method: "POST",
    path: "/public/assistant",
    auth: "public",
    handler: async (c) => {
      limitPublic(c, `assistant:${clientIp(c.req)}`, 30);
      const body = z.object({ slug: z.string(), query: z.string().min(1).max(300), outletId: z.string().optional() }).parse(c.body);
      const ctx = resolveSlug(c.db, body.slug);
      const menu = publicMenu(c.db, ctx.restaurantId, ctx.outletId) as {
        items: { id: string; name: string; description: string; price_paise: number; kind: string; category_id: string }[];
        categories: { id: string; name: string }[];
      };
      const q = body.query.toLowerCase();
      const words = q.split(/\s+/).filter((w) => w.length > 2);
      const scored = menu.items
        .map((item) => {
          const cat = menu.categories.find((x) => x.id === item.category_id)?.name || "";
          const hay = `${item.name} ${item.description} ${cat} ${item.kind}`.toLowerCase();
          let score = 0;
          if (hay.includes(q)) score += 5;
          for (const w of words) if (hay.includes(w)) score += 1;
          if (q.includes("veg") && item.kind === "veg") score += 1;
          if ((q.includes("spicy") || q.includes("hot")) && /spicy|chilli|masala|pepper|tandoor/i.test(hay)) score += 2;
          return { item, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 6)
        .map((x) => x.item);
      const reply =
        scored.length > 0
          ? `Here are ${scored.length} dishes that match "${body.query}".`
          : `I could not find a dish matching "${body.query}". Try asking for veg, spicy, biryani, dessert or drinks.`;
      const output = { reply, items: scored };
      c.db
        .prepare(`INSERT INTO ai_jobs (id, restaurant_id, outlet_id, kind, status, input_json, output_json, created_at) VALUES (?, ?, ?, 'assistant', 'completed', ?, ?, ?)`)
        .run(newId(), ctx.restaurantId, ctx.outletId, JSON.stringify({ query: body.query }), JSON.stringify({ matches: scored.length }), nowIso());
      return output;
    },
  },
  {
    method: "GET",
    path: "/public/reservations/slots",
    auth: "public",
    handler: async (c) => {
      const slug = c.query.get("slug") || "";
      const date = c.query.get("date") || new Date().toISOString().slice(0, 10);
      const ctx = resolveSlug(c.db, slug);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw badRequest("Invalid date");
      const slots = c.db
        .prepare(`SELECT id, name, start_time, end_time, capacity FROM slots WHERE restaurant_id = ? AND outlet_id = ? AND active = 1 ORDER BY start_time`)
        .all(ctx.restaurantId, ctx.outletId) as { id: string; capacity: number }[];
      const reservedAt = `${date}T12:00:00.000Z`;
      return slots.map((s) => {
        const r = slotRemaining(c.db, ctx.restaurantId, ctx.outletId, s.id, reservedAt);
        return { ...s, ...r };
      });
    },
  },
  {
    method: "POST",
    path: "/public/reservations",
    auth: "public",
    handler: async (c) => {
      limitPublic(c, `reservations:${clientIp(c.req)}`, 20);
      const body = z
        .object({
          slug: z.string(),
          customerName: z.string().min(1).max(100),
          phone: z.string().regex(/^\d{10}$/, "10-digit phone required"),
          partySize: z.number().int().min(1).max(50),
          slotId: z.string(),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          notes: z.string().max(500).optional(),
        })
        .parse(c.body);
      const ctx = resolveSlug(c.db, body.slug);
      const slot = c.db.prepare(`SELECT * FROM slots WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND active = 1`).get(body.slotId, ctx.restaurantId, ctx.outletId) as
        | { id: string; start_time: string }
        | undefined;
      if (!slot) throw badRequest("Invalid time slot");
      const reservedAt = `${body.date}T${slot.start_time}:00.000Z`;
      assertSlotCapacity(c.db, ctx.restaurantId, ctx.outletId, body.slotId, reservedAt, body.partySize);
      const id = newId();
      const ts = nowIso();
      c.db
        .prepare(
          `INSERT INTO reservations (id, restaurant_id, outlet_id, customer_name, phone, party_size, slot_id, reserved_at, status, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
        )
        .run(id, ctx.restaurantId, ctx.outletId, body.customerName.trim(), body.phone, body.partySize, body.slotId, reservedAt, body.notes ?? null, ts, ts);
      return { id, status: "pending", reservedAt, message: "Booking received. The restaurant will confirm shortly." };
    },
  },
  {
    method: "GET",
    path: "/public/plans",
    auth: "public",
    handler: async (c) => ({
      currency: "INR",
      billingPeriod: "month",
      plans: listPublicPlans(c.db),
    }),
  },
  {
    method: "GET",
    path: "/public/demo-accounts",
    auth: "public",
    handler: async (c) => {
      const password = demoPassword();
      const surface = c.query.get("surface") || "app";
      if (!password) return { enabled: false, accounts: [] };
      return {
        enabled: true,
        accounts: DEMO_ACCOUNTS.filter((a) => a.surface === surface).map((a) => ({
          id: a.id,
          label: a.label,
          detail: a.detail,
          identifier: a.identifier,
          role: a.role,
          password,
        })),
      };
    },
  },
];
