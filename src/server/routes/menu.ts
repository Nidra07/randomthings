import { z } from "zod";
import { newId, nowIso, tx } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { authorize, readTenant, asInt, asBool } from "../guards";
import type { Route } from "../router";
import { runMenuScan } from "../services/ai";

const itemSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(1000).optional().default(""),
  categoryId: z.string().optional().nullable(),
  pricePaise: z.number().int().min(0).max(100_000_000),
  taxRateBps: z.number().int().min(0).max(2800).nullable().optional(),
  hsn: z.string().max(12).optional(),
  kind: z.enum(["veg", "nonveg", "egg", "other"]).optional().default("veg"),
  available: z.boolean().optional().default(true),
  imageUrl: z.string().max(500).nullable().optional(),
  stationId: z.string().nullable().optional(),
  prepMinutes: z.number().int().min(0).max(240).optional().default(10),
  sortOrder: z.number().int().optional().default(0),
  isCombo: z.boolean().optional().default(false),
});

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((x) => x.trim() !== "")) rows.push(row);
  }
  return rows;
}

export const menuRoutes: Route[] = [
  {
    method: "GET",
    path: "/menu",
    handler: async (c) => {
      const t = readTenant(c);
      const categories = c.db
        .prepare(`SELECT * FROM categories WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, name ASC`)
        .all(t.restaurantId);
      const items = c.db
        .prepare(
          `SELECT i.*, cat.name AS category_name, s.name AS station_name,
                  COALESCE(ov.price_paise, i.price_paise) AS effective_price_paise,
                  COALESCE(ov.available, i.available) AS effective_available
           FROM menu_items i
           LEFT JOIN categories cat ON cat.id = i.category_id
           LEFT JOIN stations s ON s.id = i.station_id
           LEFT JOIN outlet_item_overrides ov ON ov.item_id = i.id AND ov.outlet_id = ?
           WHERE i.restaurant_id = ? AND i.deleted_at IS NULL
           ORDER BY i.sort_order ASC, i.name ASC`
        )
        .all(t.outletId, t.restaurantId) as { id: string }[];
      const variants = c.db.prepare(`SELECT * FROM item_variants WHERE restaurant_id = ? AND active = 1`).all(t.restaurantId) as {
        id: string;
        item_id: string;
      }[];
      const groups = c.db.prepare(`SELECT * FROM modifier_groups WHERE restaurant_id = ?`).all(t.restaurantId) as { id: string }[];
      const modifiers = c.db.prepare(`SELECT * FROM modifiers WHERE restaurant_id = ? AND active = 1`).all(t.restaurantId) as {
        group_id: string;
      }[];
      const itemGroups = c.db
        .prepare(`SELECT img.item_id, img.group_id FROM item_modifier_groups img JOIN menu_items i ON i.id = img.item_id WHERE i.restaurant_id = ?`)
        .all(t.restaurantId);
      const stations = c.db.prepare(`SELECT * FROM stations WHERE restaurant_id = ? AND outlet_id = ?`).all(t.restaurantId, t.outletId);
      return {
        categories,
        items: items.map((i) => ({
          ...i,
          variants: variants.filter((v) => v.item_id === i.id),
        })),
        modifier_groups: groups.map((g) => ({ ...g, modifiers: modifiers.filter((m) => m.group_id === g.id) })),
        item_modifier_groups: itemGroups,
        stations,
      };
    },
  },
  {
    method: "POST",
    path: "/menu/categories",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const body = z.object({ name: z.string().min(1).max(80), sortOrder: z.number().int().optional() }).parse(c.body);
      const id = newId();
      const ts = nowIso();
      c.db.prepare(`INSERT INTO categories (id, restaurant_id, name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
        id,
        t.restaurantId,
        body.name.trim(),
        body.sortOrder ?? 0,
        ts,
        ts
      );
      return c.db.prepare(`SELECT * FROM categories WHERE id = ?`).get(id);
    },
  },
  {
    method: "PATCH",
    path: "/menu/categories/:id",
    handler: async (c) => {
      const t = authorize(c, "menu.manage", { entityType: "category", entityId: c.params.id });
      const body = z.object({ name: z.string().min(1).max(80).optional(), sortOrder: z.number().int().optional(), active: z.boolean().optional() }).parse(c.body);
      const existing = c.db.prepare(`SELECT * FROM categories WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(c.params.id, t.restaurantId) as
        | { id: string; name: string; sort_order: number; active: number }
        | undefined;
      if (!existing) throw notFound("Category not found");
      c.db
        .prepare(`UPDATE categories SET name = ?, sort_order = ?, active = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`)
        .run(body.name?.trim() ?? existing.name, body.sortOrder ?? existing.sort_order, body.active != null ? (body.active ? 1 : 0) : existing.active, nowIso(), existing.id, t.restaurantId);
      return c.db.prepare(`SELECT * FROM categories WHERE id = ?`).get(existing.id);
    },
  },
  {
    method: "DELETE",
    path: "/menu/categories/:id",
    handler: async (c) => {
      const t = authorize(c, "menu.manage", { entityType: "category", entityId: c.params.id });
      const res = c.db
        .prepare(`UPDATE categories SET deleted_at = ?, updated_at = ? WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`)
        .run(nowIso(), nowIso(), c.params.id, t.restaurantId);
      if (res.changes === 0) throw notFound("Category not found");
      c.db.prepare(`UPDATE menu_items SET category_id = NULL WHERE category_id = ? AND restaurant_id = ?`).run(c.params.id, t.restaurantId);
      return { ok: true };
    },
  },
  {
    method: "POST",
    path: "/menu/items",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const body = itemSchema.parse(c.body);
      if (body.categoryId) {
        const cat = c.db.prepare(`SELECT id FROM categories WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(body.categoryId, t.restaurantId);
        if (!cat) throw badRequest("Invalid category");
      }
      if (body.stationId) {
        const st = c.db.prepare(`SELECT id FROM stations WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`).get(body.stationId, t.restaurantId, t.outletId);
        if (!st) throw badRequest("Invalid station");
      }
      const id = newId();
      const ts = nowIso();
      c.db
        .prepare(
          `INSERT INTO menu_items (id, restaurant_id, category_id, name, description, price_paise, tax_rate_bps, hsn, kind, available, image_url, station_id, prep_minutes, sort_order, is_combo, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          t.restaurantId,
          body.categoryId ?? null,
          body.name.trim(),
          body.description ?? "",
          body.pricePaise,
          body.taxRateBps ?? null,
          body.hsn || "996331",
          body.kind,
          body.available ? 1 : 0,
          body.imageUrl ?? null,
          body.stationId ?? null,
          body.prepMinutes,
          body.sortOrder,
          body.isCombo ? 1 : 0,
          ts,
          ts
        );
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "menu.item_created",
        entityType: "menu_item",
        entityId: id,
        after: { name: body.name, pricePaise: body.pricePaise },
      });
      return c.db.prepare(`SELECT * FROM menu_items WHERE id = ?`).get(id);
    },
  },
  {
    method: "PATCH",
    path: "/menu/items/:id",
    handler: async (c) => {
      const t = authorize(c, "menu.manage", { entityType: "menu_item", entityId: c.params.id });
      const existing = c.db
        .prepare(`SELECT * FROM menu_items WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`)
        .get(c.params.id, t.restaurantId) as Record<string, unknown> | undefined;
      if (!existing) throw notFound("Menu item not found");
      const body = itemSchema.partial().extend({ available: z.boolean().optional() }).parse(c.body);
      const fields: string[] = [];
      const values: (string | number | null)[] = [];
      const map: Record<string, unknown> = {
        name: body.name?.trim(),
        description: body.description,
        category_id: body.categoryId,
        price_paise: body.pricePaise,
        tax_rate_bps: body.taxRateBps === undefined ? undefined : body.taxRateBps,
        hsn: body.hsn,
        kind: body.kind,
        available: body.available === undefined ? undefined : body.available ? 1 : 0,
        image_url: body.imageUrl,
        station_id: body.stationId,
        prep_minutes: body.prepMinutes,
        sort_order: body.sortOrder,
        is_combo: body.isCombo === undefined ? undefined : body.isCombo ? 1 : 0,
      };
      for (const [k, v] of Object.entries(map)) {
        if (v !== undefined) {
          fields.push(`${k} = ?`);
          values.push(v as string | number | null);
        }
      }
      if (fields.length > 0) {
        fields.push("updated_at = ?");
        values.push(nowIso());
        c.db.prepare(`UPDATE menu_items SET ${fields.join(", ")} WHERE id = ? AND restaurant_id = ?`).run(...values, c.params.id, t.restaurantId);
      }
      if (body.pricePaise !== undefined && body.pricePaise !== existing.price_paise) {
        writeAudit(c.db, {
          restaurantId: t.restaurantId,
          outletId: t.outletId,
          actorUserId: t.userId,
          actorRole: t.role,
          action: "menu.price_changed",
          entityType: "menu_item",
          entityId: c.params.id,
          before: { pricePaise: existing.price_paise },
          after: { pricePaise: body.pricePaise },
        });
      }
      return c.db.prepare(`SELECT * FROM menu_items WHERE id = ?`).get(c.params.id);
    },
  },
  {
    method: "DELETE",
    path: "/menu/items/:id",
    handler: async (c) => {
      const t = authorize(c, "menu.manage", { entityType: "menu_item", entityId: c.params.id });
      const res = c.db
        .prepare(`UPDATE menu_items SET deleted_at = ?, available = 0, updated_at = ? WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`)
        .run(nowIso(), nowIso(), c.params.id, t.restaurantId);
      if (res.changes === 0) throw notFound("Menu item not found");
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "menu.item_deleted",
        entityType: "menu_item",
        entityId: c.params.id,
      });
      return { ok: true };
    },
  },
  {
    method: "POST",
    path: "/menu/items/:id/variants",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const body = z.object({ name: z.string().min(1).max(60), priceDeltaPaise: z.number().int().min(-100_000_000).max(100_000_000) }).parse(c.body);
      const item = c.db.prepare(`SELECT id FROM menu_items WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(c.params.id, t.restaurantId);
      if (!item) throw notFound("Menu item not found");
      const id = newId();
      c.db.prepare(`INSERT INTO item_variants (id, item_id, restaurant_id, name, price_delta_paise) VALUES (?, ?, ?, ?, ?)`).run(
        id,
        c.params.id,
        t.restaurantId,
        body.name.trim(),
        body.priceDeltaPaise
      );
      return c.db.prepare(`SELECT * FROM item_variants WHERE id = ?`).get(id);
    },
  },
  {
    method: "DELETE",
    path: "/menu/variants/:id",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const res = c.db.prepare(`UPDATE item_variants SET active = 0 WHERE id = ? AND restaurant_id = ?`).run(c.params.id, t.restaurantId);
      if (res.changes === 0) throw notFound("Variant not found");
      return { ok: true };
    },
  },
  {
    method: "POST",
    path: "/menu/modifier-groups",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const body = z.object({ name: z.string().min(1).max(60), minSelect: z.number().int().min(0).optional(), maxSelect: z.number().int().min(1).optional() }).parse(c.body);
      const id = newId();
      c.db.prepare(`INSERT INTO modifier_groups (id, restaurant_id, name, min_select, max_select) VALUES (?, ?, ?, ?, ?)`).run(
        id,
        t.restaurantId,
        body.name.trim(),
        body.minSelect ?? 0,
        body.maxSelect ?? 3
      );
      return c.db.prepare(`SELECT * FROM modifier_groups WHERE id = ?`).get(id);
    },
  },
  {
    method: "POST",
    path: "/menu/modifiers",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const body = z.object({ groupId: z.string(), name: z.string().min(1).max(60), pricePaise: z.number().int().min(0).max(10_000_000) }).parse(c.body);
      const group = c.db.prepare(`SELECT id FROM modifier_groups WHERE id = ? AND restaurant_id = ?`).get(body.groupId, t.restaurantId);
      if (!group) throw notFound("Modifier group not found");
      const id = newId();
      c.db.prepare(`INSERT INTO modifiers (id, restaurant_id, group_id, name, price_paise) VALUES (?, ?, ?, ?, ?)`).run(
        id,
        t.restaurantId,
        body.groupId,
        body.name.trim(),
        body.pricePaise
      );
      return c.db.prepare(`SELECT * FROM modifiers WHERE id = ?`).get(id);
    },
  },
  {
    method: "POST",
    path: "/menu/items/:id/modifier-groups",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const body = z.object({ groupId: z.string() }).parse(c.body);
      const item = c.db.prepare(`SELECT id FROM menu_items WHERE id = ? AND restaurant_id = ?`).get(c.params.id, t.restaurantId);
      const group = c.db.prepare(`SELECT id FROM modifier_groups WHERE id = ? AND restaurant_id = ?`).get(body.groupId, t.restaurantId);
      if (!item || !group) throw notFound("Item or group not found");
      c.db.prepare(`INSERT OR IGNORE INTO item_modifier_groups (item_id, group_id) VALUES (?, ?)`).run(c.params.id, body.groupId);
      return { ok: true };
    },
  },
  {
    method: "PATCH",
    path: "/menu/outlet-overrides/:itemId",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const body = z.object({ available: z.boolean().nullable().optional(), pricePaise: z.number().int().min(0).nullable().optional() }).parse(c.body);
      const item = c.db.prepare(`SELECT id FROM menu_items WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(c.params.itemId, t.restaurantId);
      if (!item) throw notFound("Menu item not found");
      c.db
        .prepare(
          `INSERT INTO outlet_item_overrides (restaurant_id, outlet_id, item_id, available, price_paise) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(outlet_id, item_id) DO UPDATE SET available = excluded.available, price_paise = excluded.price_paise`
        )
        .run(
          t.restaurantId,
          t.outletId,
          c.params.itemId,
          body.available === undefined || body.available === null ? null : body.available ? 1 : 0,
          body.pricePaise ?? null
        );
      return { ok: true };
    },
  },
  {
    method: "POST",
    path: "/menu/import",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const body = z.object({ csv: z.string().min(1), apply: z.boolean().optional().default(false) }).parse(c.body);
      const rows = parseCsv(body.csv);
      if (rows.length < 2) throw badRequest("CSV needs a header row and at least one item");
      const header = rows[0].map((h) => h.trim().toLowerCase());
      const idx = (name: string) => header.indexOf(name);
      if (idx("name") === -1 || idx("price") === -1) throw badRequest("CSV must include name and price columns");
      const preview = rows.slice(1).map((r, i) => {
        const errors: string[] = [];
        const name = (r[idx("name")] || "").trim();
        const categoryName = idx("category") >= 0 ? (r[idx("category")] || "").trim() : "";
        const priceRupees = Number((r[idx("price")] || "").trim());
        const taxPercent = idx("tax_percent") >= 0 ? Number((r[idx("tax_percent")] || "").trim() || "0") : null;
        const kind = idx("kind") >= 0 ? (r[idx("kind")] || "veg").trim().toLowerCase() : "veg";
        const hsn = idx("hsn") >= 0 ? (r[idx("hsn")] || "996331").trim() : "996331";
        const description = idx("description") >= 0 ? (r[idx("description")] || "").trim() : "";
        if (!name) errors.push("name is required");
        if (!Number.isFinite(priceRupees) || priceRupees < 0) errors.push("price must be a non-negative number");
        if (taxPercent != null && (!Number.isFinite(taxPercent) || taxPercent < 0 || taxPercent > 28)) errors.push("tax_percent must be 0-28");
        if (!["veg", "nonveg", "egg", "other"].includes(kind)) errors.push("kind must be veg, nonveg, egg or other");
        return {
          row: i + 2,
          ok: errors.length === 0,
          errors,
          data: {
            name,
            category: categoryName || "Imported",
            pricePaise: Number.isFinite(priceRupees) ? Math.round(priceRupees * 100) : 0,
            taxRateBps: taxPercent != null && Number.isFinite(taxPercent) ? Math.round(taxPercent * 100) : null,
            kind,
            hsn,
            description,
          },
        };
      });
      const valid = preview.every((p) => p.ok);
      if (!body.apply) {
        return { preview, summary: { total: preview.length, valid: preview.filter((p) => p.ok).length, invalid: preview.filter((p) => !p.ok).length } };
      }
      if (!valid) throw badRequest("Fix CSV errors before applying", preview.filter((p) => !p.ok));
      const inserted = tx(c.db, () => {
        let count = 0;
        const ts = nowIso();
        for (const p of preview) {
          let cat = c.db.prepare(`SELECT id FROM categories WHERE restaurant_id = ? AND name = ? AND deleted_at IS NULL`).get(t.restaurantId, p.data.category) as
            | { id: string }
            | undefined;
          if (!cat) {
            cat = { id: newId() };
            c.db.prepare(`INSERT INTO categories (id, restaurant_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(
              cat.id,
              t.restaurantId,
              p.data.category,
              ts,
              ts
            );
          }
          c.db
            .prepare(
              `INSERT INTO menu_items (id, restaurant_id, category_id, name, description, price_paise, tax_rate_bps, hsn, kind, available, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
            )
            .run(newId(), t.restaurantId, cat.id, p.data.name, p.data.description, p.data.pricePaise, p.data.taxRateBps, p.data.hsn, p.data.kind, ts, ts);
          count++;
        }
        return count;
      });
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "menu.import",
        entityType: "menu_item",
        after: { imported: inserted },
      });
      return { imported: inserted };
    },
  },
  {
    method: "GET",
    path: "/menu/export",
    handler: async (c) => {
      const t = readTenant(c);
      const rows = c.db
        .prepare(
          `SELECT i.id, i.name, i.description, COALESCE(cat.name, '') AS category, i.price_paise, i.tax_rate_bps, i.hsn, i.kind,
                  COALESCE(ov.available, i.available) AS available, i.is_combo, i.prep_minutes
           FROM menu_items i
           LEFT JOIN categories cat ON cat.id = i.category_id
           LEFT JOIN outlet_item_overrides ov ON ov.item_id = i.id AND ov.outlet_id = ?
           WHERE i.restaurant_id = ? AND i.deleted_at IS NULL
           ORDER BY cat.name, i.name`
        )
        .all(t.outletId, t.restaurantId) as Record<string, unknown>[];
      const format = (c.query.get("format") || "json").toLowerCase();
      if (!["json", "csv"].includes(format)) throw badRequest("format must be json or csv");
      if (format === "json") return { items: rows };
      const escape = (v: unknown) => {
        const s = v === null || v === undefined ? "" : String(v);
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const header = ["name", "description", "category", "price", "tax_percent", "hsn", "kind", "available", "is_combo", "prep_minutes"];
      const lines = [header.join(",")];
      for (const r of rows) {
        lines.push(
          [
            r.name,
            r.description,
            r.category,
            ((Number(r.price_paise) || 0) / 100).toFixed(2),
            r.tax_rate_bps == null ? "" : ((Number(r.tax_rate_bps) || 0) / 100).toString(),
            r.hsn,
            r.kind,
            Number(r.available) ? "yes" : "no",
            Number(r.is_combo) ? "yes" : "no",
            r.prep_minutes,
          ]
            .map(escape)
            .join(",")
        );
      }
      return new Response(lines.join("\n"), {
        status: 200,
        headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="menu.csv"' },
      });
    },
  },
  {
    method: "GET",
    path: "/combos",
    handler: async (c) => {
      const t = readTenant(c);
      const combos = c.db
        .prepare(`SELECT * FROM combos WHERE restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL ORDER BY name`)
        .all(t.restaurantId, t.outletId) as { id: string }[];
      const lines = c.db.prepare(`SELECT * FROM combo_lines WHERE restaurant_id = ? ORDER BY created_at`).all(t.restaurantId) as {
        combo_id: string;
      }[];
      return { combos: combos.map((x) => ({ ...x, lines: lines.filter((l) => l.combo_id === x.id) })) };
    },
  },
  {
    method: "POST",
    path: "/combos",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const body = z
        .object({
          name: z.string().trim().min(1).max(120),
          description: z.string().max(1000).optional().default(""),
          pricePaise: z.number().int().min(0).max(100_000_000),
          categoryId: z.string().nullable().optional(),
          available: z.boolean().optional().default(true),
          items: z
            .array(z.object({ itemId: z.string(), variantId: z.string().nullable().optional(), qty: z.number().int().min(1).max(99).optional().default(1) }))
            .min(1),
        })
        .parse(c.body);
      if (body.categoryId) {
        const cat = c.db.prepare(`SELECT id FROM categories WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(body.categoryId, t.restaurantId);
        if (!cat) throw badRequest("Invalid category");
      }
      for (const line of body.items) {
        const item = c.db
          .prepare(`SELECT id, is_combo FROM menu_items WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`)
          .get(line.itemId, t.restaurantId) as { is_combo: number } | undefined;
        if (!item) throw badRequest("Invalid combo item");
        if (item.is_combo) throw badRequest("A combo cannot contain another combo");
        if (line.variantId) {
          const v = c.db.prepare(`SELECT id FROM item_variants WHERE id = ? AND item_id = ? AND restaurant_id = ? AND active = 1`).get(line.variantId, line.itemId, t.restaurantId);
          if (!v) throw badRequest("Invalid combo item variant");
        }
      }
      const combo = tx(c.db, () => {
        const id = newId();
        const ts = nowIso();
        c.db
          .prepare(
            `INSERT INTO combos (id, restaurant_id, outlet_id, name, description, price_paise, active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(id, t.restaurantId, t.outletId, body.name, body.description ?? "", body.pricePaise, body.available ? 1 : 0, ts, ts);
        c.db
          .prepare(
            `INSERT INTO menu_items (id, restaurant_id, category_id, name, description, price_paise, tax_rate_bps, hsn, kind, available, prep_minutes, is_combo, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL, '996331', 'veg', ?, 15, 1, ?, ?)`
          )
          .run(id, t.restaurantId, body.categoryId ?? null, body.name, body.description ?? "", body.pricePaise, body.available ? 1 : 0, ts, ts);
        for (const line of body.items) {
          c.db
            .prepare(
              `INSERT INTO combo_lines (id, restaurant_id, combo_id, item_id, variant_id, qty, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(newId(), t.restaurantId, id, line.itemId, line.variantId ?? null, line.qty ?? 1, ts, ts);
        }
        writeAudit(c.db, {
          restaurantId: t.restaurantId,
          outletId: t.outletId,
          actorUserId: t.userId,
          actorRole: t.role,
          action: "menu.combo_created",
          entityType: "combo",
          entityId: id,
          after: { name: body.name, pricePaise: body.pricePaise, items: body.items.length },
        });
        return id;
      });
      const row = c.db.prepare(`SELECT * FROM combos WHERE id = ?`).get(combo);
      const lines = c.db.prepare(`SELECT * FROM combo_lines WHERE combo_id = ?`).all(combo);
      return { ...(row as object), lines };
    },
  },
  {
    method: "PATCH",
    path: "/combos/:id",
    handler: async (c) => {
      const t = authorize(c, "menu.manage", { entityType: "combo", entityId: c.params.id });
      const existing = c.db
        .prepare(`SELECT * FROM combos WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL`)
        .get(c.params.id, t.restaurantId, t.outletId) as
        | { id: string; name: string; description: string; price_paise: number; active: number }
        | undefined;
      if (!existing) throw notFound("Combo not found");
      const body = z
        .object({
          name: z.string().trim().min(1).max(120).optional(),
          description: z.string().max(1000).optional(),
          pricePaise: z.number().int().min(0).max(100_000_000).optional(),
          available: z.boolean().optional(),
        })
        .parse(c.body);
      const ts = nowIso();
      const name = body.name ?? existing.name;
      const description = body.description ?? existing.description;
      const price = body.pricePaise ?? existing.price_paise;
      const active = body.available === undefined ? existing.active : body.available ? 1 : 0;
      tx(c.db, () => {
        c.db
          .prepare(`UPDATE combos SET name = ?, description = ?, price_paise = ?, active = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`)
          .run(name, description, price, active, ts, existing.id, t.restaurantId);
        c.db
          .prepare(`UPDATE menu_items SET name = ?, description = ?, price_paise = ?, available = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`)
          .run(name, description, price, active, ts, existing.id, t.restaurantId);
        writeAudit(c.db, {
          restaurantId: t.restaurantId,
          outletId: t.outletId,
          actorUserId: t.userId,
          actorRole: t.role,
          action: "menu.combo_updated",
          entityType: "combo",
          entityId: existing.id,
          before: { name: existing.name, pricePaise: existing.price_paise, active: existing.active },
          after: { name, pricePaise: price, active },
        });
      });
      const row = c.db.prepare(`SELECT * FROM combos WHERE id = ?`).get(existing.id);
      const lines = c.db.prepare(`SELECT * FROM combo_lines WHERE combo_id = ?`).all(existing.id);
      return { ...(row as object), lines };
    },
  },
  {
    method: "DELETE",
    path: "/combos/:id",
    handler: async (c) => {
      const t = authorize(c, "menu.manage", { entityType: "combo", entityId: c.params.id });
      const existing = c.db
        .prepare(`SELECT id FROM combos WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND deleted_at IS NULL`)
        .get(c.params.id, t.restaurantId, t.outletId);
      if (!existing) throw notFound("Combo not found");
      const ts = nowIso();
      tx(c.db, () => {
        c.db.prepare(`UPDATE combos SET deleted_at = ?, active = 0, updated_at = ? WHERE id = ? AND restaurant_id = ?`).run(ts, ts, c.params.id, t.restaurantId);
        c.db.prepare(`UPDATE menu_items SET deleted_at = ?, available = 0, updated_at = ? WHERE id = ? AND restaurant_id = ?`).run(ts, ts, c.params.id, t.restaurantId);
        writeAudit(c.db, {
          restaurantId: t.restaurantId,
          outletId: t.outletId,
          actorUserId: t.userId,
          actorRole: t.role,
          action: "menu.combo_deleted",
          entityType: "combo",
          entityId: c.params.id,
        });
      });
      return { ok: true };
    },
  },
  {
    method: "POST",
    path: "/menu/scan",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const body = z
        .object({
          fileName: z.string().trim().min(1).max(200),
          mime: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"]),
          dataBase64: z.string().min(1),
        })
        .parse(c.body);
      return runMenuScan(c.db, t, body);
    },
  },
];
