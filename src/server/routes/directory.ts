import { z } from "zod";
import { newId, nowIso, tx } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { authorize, readTenant, requirePlatformAdmin } from "../guards";
import type { Route } from "../router";

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export const directoryRoutes: Route[] = [
  {
    method: "GET",
    path: "/verifications",
    handler: async (c) => {
      const t = authorize(c, "settings.manage");
      return c.db.prepare(`SELECT * FROM verifications WHERE restaurant_id = ? ORDER BY created_at DESC`).all(t.restaurantId);
    },
  },
  {
    method: "POST",
    path: "/verifications",
    handler: async (c) => {
      const t = authorize(c, "settings.manage");
      const body = z
        .object({
          kind: z.enum(["fssai", "gstin", "pan", "address", "identity"]),
          documentUrl: z.string().trim().min(1).max(500),
          outletId: z.string().nullable().optional(),
        })
        .parse(c.body);
      if (body.outletId) {
        const outlet = c.db.prepare(`SELECT id FROM outlets WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(body.outletId, t.restaurantId);
        if (!outlet) throw badRequest("Invalid outlet");
      }
      const id = newId();
      const ts = nowIso();
      c.db
        .prepare(
          `INSERT INTO verifications (id, restaurant_id, outlet_id, kind, document_url, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`
        )
        .run(id, t.restaurantId, body.outletId ?? null, body.kind, body.documentUrl, ts, ts);
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "directory.verification_submitted",
        entityType: "verification",
        entityId: id,
        after: { kind: body.kind },
      });
      return c.db.prepare(`SELECT * FROM verifications WHERE id = ?`).get(id);
    },
  },
  {
    method: "PATCH",
    path: "/verifications/:id/review",
    handler: async (c) => {
      const auth = requirePlatformAdmin(c);
      const body = z
        .object({
          status: z.enum(["verified", "rejected"]),
          notes: z.string().max(500).optional(),
        })
        .parse(c.body);
      return tx(c.db, () => {
        const row = c.db.prepare(`SELECT * FROM verifications WHERE id = ?`).get(c.params.id) as
          | { id: string; restaurant_id: string; outlet_id: string | null }
          | undefined;
        if (!row) throw notFound("Verification not found");
        const ts = nowIso();
        c.db
          .prepare(`UPDATE verifications SET status = ?, notes = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`)
          .run(body.status, body.notes ?? null, auth.user.id, ts, ts, row.id);
        if (body.status === "verified") {
          c.db
            .prepare(`UPDATE directory_listings SET verified = 1, updated_at = ? WHERE restaurant_id = ? AND (outlet_id = ? OR ? IS NULL)`)
            .run(ts, row.restaurant_id, row.outlet_id, row.outlet_id);
        }
        writeAudit(c.db, {
          restaurantId: row.restaurant_id,
          outletId: row.outlet_id,
          actorUserId: auth.user.id,
          action: `directory.verification_${body.status}`,
          entityType: "verification",
          entityId: row.id,
          after: { status: body.status },
        });
        return c.db.prepare(`SELECT * FROM verifications WHERE id = ?`).get(row.id);
      });
    },
  },
  {
    method: "GET",
    path: "/directory/listing",
    handler: async (c) => {
      const t = readTenant(c);
      const row = c.db.prepare(`SELECT * FROM directory_listings WHERE restaurant_id = ? AND outlet_id = ?`).get(t.restaurantId, t.outletId);
      return row ?? null;
    },
  },
  {
    method: "PUT",
    path: "/directory/listing",
    handler: async (c) => {
      const t = authorize(c, "settings.manage");
      const body = z
        .object({
          optIn: z.boolean(),
          name: z.string().trim().min(1).max(120).optional(),
          city: z.string().trim().max(80).optional().default(""),
          cuisine: z.string().trim().max(120).optional().default(""),
          description: z.string().max(1000).optional().default(""),
        })
        .parse(c.body);
      return tx(c.db, () => {
        const outlet = c.db
          .prepare(`SELECT o.id, o.name, o.city, r.name AS restaurant_name, r.city AS restaurant_city FROM outlets o JOIN restaurants r ON r.id = o.restaurant_id WHERE o.id = ? AND o.restaurant_id = ?`)
          .get(t.outletId, t.restaurantId) as { id: string; name: string; city: string; restaurant_name: string; restaurant_city: string } | undefined;
        if (!outlet) throw notFound("Outlet not found");
        const existing = c.db.prepare(`SELECT * FROM directory_listings WHERE restaurant_id = ? AND outlet_id = ?`).get(t.restaurantId, t.outletId) as
          | { id: string; slug: string; verified: number }
          | undefined;
        const name = body.name || outlet.name || outlet.restaurant_name;
        const ts = nowIso();
        if (existing) {
          c.db
            .prepare(`UPDATE directory_listings SET name = ?, city = ?, cuisine = ?, description = ?, opt_in = ?, published_at = ?, updated_at = ? WHERE id = ?`)
            .run(name, body.city || outlet.city || outlet.restaurant_city, body.cuisine, body.description, body.optIn ? 1 : 0, body.optIn ? ts : null, ts, existing.id);
        } else {
          const base = slugify(name || outlet.restaurant_name) || "restaurant";
          let slug = base;
          for (let i = 1; c.db.prepare(`SELECT id FROM directory_listings WHERE slug = ?`).get(slug); i++) slug = `${base}-${i}`;
          c.db
            .prepare(
              `INSERT INTO directory_listings (id, restaurant_id, outlet_id, slug, name, city, cuisine, description, opt_in, verified, published_at, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
            )
            .run(newId(), t.restaurantId, t.outletId, slug, name, body.city || outlet.city || outlet.restaurant_city, body.cuisine, body.description, body.optIn ? 1 : 0, body.optIn ? ts : null, ts, ts);
        }
        writeAudit(c.db, {
          restaurantId: t.restaurantId,
          outletId: t.outletId,
          actorUserId: t.userId,
          actorRole: t.role,
          action: "directory.listing_updated",
          entityType: "outlet",
          entityId: t.outletId,
          after: { optIn: body.optIn },
        });
        return c.db.prepare(`SELECT * FROM directory_listings WHERE restaurant_id = ? AND outlet_id = ?`).get(t.restaurantId, t.outletId);
      });
    },
  },
  {
    method: "GET",
    path: "/directory",
    auth: "public",
    handler: async (c) => {
      const city = (c.query.get("city") || "").trim().toLowerCase();
      const rows = c.db
        .prepare(
          `SELECT d.id, d.slug, d.name, d.city, d.cuisine, d.description, d.verified, d.published_at
           FROM directory_listings d JOIN restaurants r ON r.id = d.restaurant_id
           WHERE d.opt_in = 1 AND r.status = 'active' AND d.published_at IS NOT NULL
           ORDER BY d.verified DESC, d.name`
        )
        .all() as { city: string }[];
      return city ? rows.filter((r) => r.city.toLowerCase().includes(city)) : rows;
    },
  },
  {
    method: "GET",
    path: "/directory/:slug",
    auth: "public",
    handler: async (c) => {
      const row = c.db
        .prepare(
          `SELECT d.id, d.slug, d.name, d.city, d.cuisine, d.description, d.verified, d.published_at, d.restaurant_id, d.outlet_id
           FROM directory_listings d JOIN restaurants r ON r.id = d.restaurant_id
           WHERE d.slug = ? AND d.opt_in = 1 AND r.status = 'active' AND d.published_at IS NOT NULL`
        )
        .get(c.params.slug);
      if (!row) throw notFound("Listing not found");
      return row;
    },
  },
  {
    method: "GET",
    path: "/sitemap.xml",
    auth: "public",
    handler: async (c) => {
      const base = (process.env.APP_URL || c.url.origin || "https://example.com").replace(/\/+$/, "");
      const rows = c.db
        .prepare(
          `SELECT d.slug, d.updated_at FROM directory_listings d JOIN restaurants r ON r.id = d.restaurant_id
           WHERE d.opt_in = 1 AND r.status = 'active' AND d.published_at IS NOT NULL ORDER BY d.updated_at DESC`
        )
        .all() as { slug: string; updated_at: string }[];
      const urls = [{ loc: `${base}/`, lastmod: null as string | null }, ...rows.map((r) => ({ loc: `${base}/directory/${r.slug}`, lastmod: r.updated_at }))];
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
        .map((u) => `  <url><loc>${u.loc.replace(/&/g, "&amp;")}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ""}</url>`)
        .join("\n")}\n</urlset>`;
      return new Response(xml, { status: 200, headers: { "content-type": "application/xml; charset=utf-8" } });
    },
  },
];
