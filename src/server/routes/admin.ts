import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { newId, nowIso, tx, defaultDbPath } from "@/lib/db";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { hashSecret, verifySecret, sha256, randomToken, hmac } from "@/lib/crypto";
import { ensurePinHash, createSession, SESSION_COOKIE, SESSION_TTL_DAYS } from "@/lib/auth";
import { ACTIONS, isPlatformAction, permFor, type Perm } from "@/lib/permissions";
import { DEFAULT_SETTINGS, getSettingsMap, redactSettings, setSetting } from "@/lib/settings";
import { writeAudit, notify } from "@/lib/audit";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { authorize, readTenant, requirePlatformAdmin, asString } from "../guards";
import { jsonResponse } from "../api";
import type { Route } from "../router";
import { createOrder, createKotsForOrder } from "../services/orders";

const uploadsDir = () => path.join(process.cwd(), "data", "uploads");
const backupsDir = () => path.join(process.cwd(), "data", "backups");

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
}

function contentTypeFor(name: string): string {
  const ext = path.extname(name).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "application/octet-stream";
}

function detectImageExt(buf: Buffer): string | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return ".png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ".jpg";
  if (buf.length >= 6 && (buf.subarray(0, 6).toString("ascii") === "GIF87a" || buf.subarray(0, 6).toString("ascii") === "GIF89a")) return ".gif";
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return ".webp";
  return null;
}

function validateOverrides(raw: unknown): string {
  if (raw == null) return "{}";
  const obj = raw as Record<string, unknown>;
  if (typeof obj !== "object" || Array.isArray(obj)) throw badRequest("Overrides must be an object");
  const out: Record<string, Perm> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!(ACTIONS as readonly string[]).includes(k) || isPlatformAction(k)) {
      throw badRequest(`Unknown or protected permission override: ${k}`);
    }
    if (v !== "Y" && v !== "P" && v !== "-") throw badRequest(`Invalid override value for ${k}`);
    out[k] = v;
  }
  return JSON.stringify(out);
}

const staffCreateSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().regex(/^\d{10}$/, "10-digit phone required"),
  password: z.string().min(8).max(200),
  role: z.enum(["owner", "manager", "cashier", "waiter", "kitchen"]),
  pin: z.string().regex(/^\d{4,8}$/).optional().or(z.literal("")),
  overrides: z.record(z.string(), z.string()).optional(),
});

export const adminRoutes: Route[] = [
  {
    method: "GET",
    path: "/staff",
    handler: async (c) => {
      const t = authorize(c, "staff.view");
      return c.db
        .prepare(
          `SELECT m.id, m.user_id, m.role, m.active, m.override_json, m.locked_until, m.failed_pin_attempts, m.created_at,
                  CASE WHEN m.pin_hash IS NULL THEN 0 ELSE 1 END AS has_pin,
                  u.name, u.email, u.phone
           FROM memberships m JOIN users u ON u.id = m.user_id
           WHERE m.restaurant_id = ? ORDER BY m.created_at ASC`
        )
        .all(t.restaurantId);
    },
  },
  {
    method: "POST",
    path: "/staff",
    handler: async (c) => {
      const t = authorize(c, "staff.manage");
      const body = staffCreateSchema.parse(c.body);
      const overrides = validateOverrides(body.overrides ?? {});
      return tx(c.db, () => {
        const ts = nowIso();
        let user = c.db
          .prepare(`SELECT id FROM users WHERE phone = ? OR (email IS NOT NULL AND email = ?)`)
          .get(body.phone, body.email || "") as { id: string } | undefined;
        let userId: string;
        if (user) {
          userId = user.id;
          const existingMembership = c.db
            .prepare(`SELECT id FROM memberships WHERE restaurant_id = ? AND user_id = ?`)
            .get(t.restaurantId, userId);
          if (existingMembership) throw conflict("This person is already on your staff");
        } else {
          userId = newId();
          c.db
            .prepare(`INSERT INTO users (id, name, email, phone, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run(userId, body.name.trim(), body.email || null, body.phone, hashSecret(body.password), ts, ts);
        }
        const membershipId = newId();
        c.db
          .prepare(`INSERT INTO memberships (id, restaurant_id, user_id, role, pin_hash, override_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(membershipId, t.restaurantId, userId, body.role, body.pin ? ensurePinHash(body.pin) : null, overrides, ts, ts);
        writeAudit(c.db, {
          restaurantId: t.restaurantId,
          outletId: t.outletId,
          actorUserId: t.userId,
          actorRole: t.role,
          action: "staff.created",
          entityType: "membership",
          entityId: membershipId,
          after: { name: body.name, role: body.role },
        });
        return c.db
          .prepare(`SELECT m.id, m.user_id, m.role, m.active, m.override_json, u.name, u.email, u.phone FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.id = ?`)
          .get(membershipId);
      });
    },
  },
  {
    method: "PATCH",
    path: "/staff/:id",
    handler: async (c) => {
      const t = authorize(c, "staff.manage", { entityType: "membership", entityId: c.params.id });
      const body = z
        .object({
          role: z.enum(["owner", "manager", "cashier", "waiter", "kitchen"]).optional(),
          active: z.boolean().optional(),
          pin: z.string().regex(/^\d{4,8}$/).nullable().optional(),
          overrides: z.record(z.string(), z.string()).optional(),
          name: z.string().min(2).max(100).optional(),
        })
        .parse(c.body);
      const m = c.db
        .prepare(`SELECT m.*, u.name AS user_name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.id = ? AND m.restaurant_id = ?`)
        .get(c.params.id, t.restaurantId) as
        | { id: string; user_id: string; role: string; active: number; override_json: string; user_name: string }
        | undefined;
      if (!m) throw notFound("Staff member not found");
      if ((body.role === undefined || body.role !== "owner") && (m.role === "owner" && (body.role || body.active === false))) {
        const owners = c.db
          .prepare(`SELECT COUNT(*) AS c FROM memberships WHERE restaurant_id = ? AND role = 'owner' AND active = 1 AND id != ?`)
          .get(t.restaurantId, m.id) as { c: number };
        if (owners.c === 0) throw conflict("At least one active owner is required");
      }
      const overrides = body.overrides !== undefined ? validateOverrides(body.overrides) : m.override_json;
      const pinHash = body.pin === undefined ? undefined : body.pin === null ? null : ensurePinHash(body.pin);
      c.db
        .prepare(
          `UPDATE memberships SET role = ?, active = ?, override_json = ?, pin_hash = CASE WHEN ? IS NULL THEN pin_hash WHEN ? = '' THEN NULL ELSE ? END, failed_pin_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ? AND restaurant_id = ?`
        )
        .run(
          body.role ?? m.role,
          body.active !== undefined ? (body.active ? 1 : 0) : m.active,
          overrides,
          body.pin === undefined ? "keep" : body.pin === null ? "" : "set",
          body.pin === null ? "" : "x",
          pinHash ?? null,
          nowIso(),
          m.id,
          t.restaurantId
        );
      if (body.name) c.db.prepare(`UPDATE users SET name = ?, updated_at = ? WHERE id = ?`).run(body.name.trim(), nowIso(), m.user_id);
      if (body.active === false) {
        c.db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND restaurant_id = ? AND revoked_at IS NULL`).run(nowIso(), m.user_id, t.restaurantId);
      }
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "staff.updated",
        entityType: "membership",
        entityId: m.id,
        before: { role: m.role, active: m.active },
        after: { role: body.role ?? m.role, active: body.active ?? !!m.active },
      });
      return c.db
        .prepare(`SELECT m.id, m.user_id, m.role, m.active, m.override_json, u.name, u.email, u.phone FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.id = ?`)
        .get(m.id);
    },
  },
  {
    method: "POST",
    path: "/staff/:id/reset-password",
    handler: async (c) => {
      const t = authorize(c, "staff.manage", { entityType: "membership", entityId: c.params.id });
      const body = z.object({ newPassword: z.string().min(8).max(200) }).parse(c.body);
      const m = c.db.prepare(`SELECT user_id FROM memberships WHERE id = ? AND restaurant_id = ?`).get(c.params.id, t.restaurantId) as { user_id: string } | undefined;
      if (!m) throw notFound("Staff member not found");
      c.db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(hashSecret(body.newPassword), nowIso(), m.user_id);
      c.db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).run(nowIso(), m.user_id);
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "staff.password_reset",
        entityType: "membership",
        entityId: c.params.id,
      });
      return { ok: true };
    },
  },
  {
    method: "GET",
    path: "/settings",
    handler: async (c) => {
      const t = readTenant(c);
      const perm = permFor(t.role, "settings.manage", c.auth?.overrides);
      if (perm === "-") throw forbidden("Not allowed to view settings");
      const map = getSettingsMap(c.db, t.restaurantId, t.outletId);
      return {
        settings: perm === "Y" ? map : redactSettings(map),
        restaurant: t.restaurant,
        outlet: t.auth.outlet,
        outlets: c.db.prepare(`SELECT id, name, address, city, state_code, pincode, gstin, phone, timezone, is_default FROM outlets WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY is_default DESC`).all(t.restaurantId),
      };
    },
  },
  {
    method: "PATCH",
    path: "/settings",
    handler: async (c) => {
      const t = authorize(c, "settings.manage");
      const body = z
        .object({
          settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
          restaurant: z
            .object({
              name: z.string().min(2).max(120).optional(),
              phone: z.string().max(15).optional(),
              email: z.string().max(120).optional(),
              gstin: z.string().max(20).nullable().optional(),
              fssai: z.string().max(20).nullable().optional(),
              address: z.string().max(300).optional(),
              city: z.string().max(80).optional(),
              stateCode: z.string().max(4).optional(),
              pincode: z.string().max(10).optional(),
              timezone: z.string().max(60).optional(),
            })
            .optional(),
          outlet: z
            .object({
              name: z.string().min(2).max(120).optional(),
              address: z.string().max(300).optional(),
              city: z.string().max(80).optional(),
              stateCode: z.string().max(4).optional(),
              pincode: z.string().max(10).optional(),
              gstin: z.string().max(20).nullable().optional(),
              phone: z.string().max(15).optional(),
            })
            .optional(),
        })
        .parse(c.body);
      const before = getSettingsMap(c.db, t.restaurantId, t.outletId);
      const numericBounds = new Map<string, { min: number; max?: number }>([
        ["tax.default_rate_bps", { min: 0, max: 2800 }],
        ["orders.max_discount_percent", { min: 0, max: 100 }],
        ["gps.radius_m", { min: 100, max: 500 }],
        ["loyalty.earn_points_per_100_rupees", { min: 0 }],
        ["loyalty.redeem_paise_per_point", { min: 0 }],
        ["loyalty.tier_silver_spend_paise", { min: 0 }],
        ["loyalty.tier_gold_spend_paise", { min: 0 }],
        ["delivery.default_fee_paise", { min: 0 }],
        ["delivery.free_above_paise", { min: 0 }],
        ["delivery.min_order_paise", { min: 0 }],
      ]);
      if (body.settings) {
        for (const [k, v] of Object.entries(body.settings)) {
          if (!(k in DEFAULT_SETTINGS)) throw badRequest(`Unknown setting: ${k}`);
          const str = String(v);
          const bounds = numericBounds.get(k);
          if (bounds) {
            const n = Number(str);
            if (!Number.isFinite(n) || n < bounds.min || (bounds.max !== undefined && n > bounds.max)) {
              throw badRequest(
                bounds.max !== undefined
                  ? `${k} must be between ${bounds.min} and ${bounds.max}`
                  : `${k} must be at least ${bounds.min}`
              );
            }
          }
          setSetting(c.db, t.restaurantId, t.outletId, k, str);
        }
      }
      const r = body.restaurant;
      if (r) {
        const cur = t.restaurant;
        c.db
          .prepare(
            `UPDATE restaurants SET name = ?, phone = ?, email = ?, gstin = ?, fssai = ?, address = ?, city = ?, state_code = ?, pincode = ?, timezone = ?, updated_at = ? WHERE id = ?`
          )
          .run(
            r.name ?? cur.name,
            r.phone ?? cur.phone,
            r.email ?? cur.email,
            r.gstin !== undefined ? r.gstin : cur.gstin,
            r.fssai !== undefined ? r.fssai : cur.fssai,
            r.address ?? cur.address,
            r.city ?? cur.city,
            r.stateCode ?? cur.state_code,
            r.pincode ?? cur.pincode,
            r.timezone ?? cur.timezone,
            nowIso(),
            t.restaurantId
          );
      }
      const o = body.outlet;
      const curOutlet = t.auth.outlet;
      if (o && curOutlet) {
        c.db
          .prepare(`UPDATE outlets SET name = ?, address = ?, city = ?, state_code = ?, pincode = ?, gstin = ?, phone = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`)
          .run(
            o.name ?? curOutlet.name,
            o.address ?? curOutlet.address,
            o.city ?? curOutlet.city,
            o.stateCode ?? curOutlet.state_code,
            o.pincode ?? curOutlet.pincode,
            o.gstin !== undefined ? o.gstin : curOutlet.gstin,
            o.phone ?? curOutlet.phone,
            nowIso(),
            t.outletId,
            t.restaurantId
          );
      }
      const after = getSettingsMap(c.db, t.restaurantId, t.outletId);
      const changed: Record<string, { before: string; after: string }> = {};
      for (const key of Object.keys(DEFAULT_SETTINGS)) {
        if (before[key] !== after[key]) changed[key] = { before: before[key], after: after[key] };
      }
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "settings.updated",
        entityType: "settings",
        entityId: t.restaurantId,
        before: { settings: redactSettings(Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, v.before]))), restaurant: body.restaurant ? t.restaurant : undefined },
        after: { settings: redactSettings(after), restaurant: body.restaurant ?? undefined, outlet: body.outlet ?? undefined },
      });
      const canSeeSecrets = permFor(t.role, "settings.manage", c.auth?.overrides) === "Y";
      return { settings: canSeeSecrets ? after : redactSettings(after), changed_keys: Object.keys(changed) };
    },
  },
  {
    method: "GET",
    path: "/outlets",
    handler: async (c) => {
      const auth = c.auth;
      if (!auth?.restaurantId || !auth.membership) throw forbidden();
      return c.db
        .prepare(`SELECT id, name, address, city, state_code, pincode, gstin, phone, timezone, is_default, created_at FROM outlets WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY is_default DESC, created_at ASC`)
        .all(auth.restaurantId);
    },
  },
  {
    method: "POST",
    path: "/outlets",
    handler: async (c) => {
      const t = authorize(c, "settings.manage");
      const body = z
        .object({
          name: z.string().min(2).max(120),
          address: z.string().max(300).optional().default(""),
          city: z.string().max(80).optional().default(""),
          stateCode: z.string().max(4).optional().default(""),
          pincode: z.string().max(10).optional().default(""),
          gstin: z.string().max(20).optional().nullable(),
          phone: z.string().max(15).optional().default(""),
          timezone: z.string().max(60).optional().default("Asia/Kolkata"),
        })
        .parse(c.body);
      const id = newId();
      const ts = nowIso();
      tx(c.db, () => {
        c.db
          .prepare(
            `INSERT INTO outlets (id, restaurant_id, name, address, city, state_code, pincode, gstin, phone, timezone, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
          )
          .run(id, t.restaurantId, body.name.trim(), body.address, body.city, body.stateCode, body.pincode, body.gstin ?? null, body.phone, body.timezone, ts, ts);
        c.db.prepare(`INSERT INTO stations (id, restaurant_id, outlet_id, name, kind) VALUES (?, ?, ?, 'Kitchen', 'kitchen')`).run(newId(), t.restaurantId, id);
      });
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: id,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "outlet.created",
        entityType: "outlet",
        entityId: id,
        after: { name: body.name },
      });
      return c.db.prepare(`SELECT * FROM outlets WHERE id = ?`).get(id);
    },
  },
  {
    method: "PATCH",
    path: "/outlets/:id",
    handler: async (c) => {
      const t = authorize(c, "settings.manage");
      const outlet = c.db.prepare(`SELECT * FROM outlets WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(c.params.id, t.restaurantId) as
        | Record<string, unknown>
        | undefined;
      if (!outlet) throw notFound("Outlet not found");
      const body = z
        .object({
          name: z.string().min(2).max(120).optional(),
          address: z.string().max(300).optional(),
          city: z.string().max(80).optional(),
          stateCode: z.string().max(4).optional(),
          pincode: z.string().max(10).optional(),
          gstin: z.string().max(20).nullable().optional(),
          phone: z.string().max(15).optional(),
          timezone: z.string().max(60).optional(),
        })
        .parse(c.body);
      c.db
        .prepare(`UPDATE outlets SET name = ?, address = ?, city = ?, state_code = ?, pincode = ?, gstin = ?, phone = ?, timezone = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?`)
        .run(
          body.name?.trim() ?? outlet.name,
          body.address ?? outlet.address,
          body.city ?? outlet.city,
          body.stateCode ?? outlet.state_code,
          body.pincode ?? outlet.pincode,
          body.gstin !== undefined ? body.gstin : outlet.gstin,
          body.phone ?? outlet.phone,
          body.timezone ?? outlet.timezone,
          nowIso(),
          c.params.id,
          t.restaurantId
        );
      return c.db.prepare(`SELECT * FROM outlets WHERE id = ?`).get(c.params.id);
    },
  },
  {
    method: "DELETE",
    path: "/outlets/:id",
    handler: async (c) => {
      const t = authorize(c, "settings.manage");
      const count = c.db.prepare(`SELECT COUNT(*) AS c FROM outlets WHERE restaurant_id = ? AND deleted_at IS NULL`).get(t.restaurantId) as { c: number };
      if (count.c <= 1) throw conflict("A restaurant needs at least one outlet");
      const res = c.db
        .prepare(`UPDATE outlets SET deleted_at = ?, updated_at = ? WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`)
        .run(nowIso(), nowIso(), c.params.id, t.restaurantId);
      if (res.changes === 0) throw notFound("Outlet not found");
      return { ok: true };
    },
  },
  {
    method: "GET",
    path: "/approvals",
    handler: async (c) => {
      const t = authorize(c, "audit.view");
      const statusFilter = c.query.get("status") || "all";
      if (!["all", "pending", "approved", "denied"].includes(statusFilter)) throw badRequest("Invalid approval status");
      const from = c.query.get("from");
      const to = c.query.get("to");
      if (from && Number.isNaN(Date.parse(from))) throw badRequest("Invalid from date");
      if (to && Number.isNaN(Date.parse(to))) throw badRequest("Invalid to date");
      const kindFilter = c.query.get("kind");
      if (kindFilter && !["void", "reprint", "discount", "other"].includes(kindFilter)) throw badRequest("Invalid approval kind");
      const rows = c.db
        .prepare(
          `SELECT a.id, a.action, a.entity_type, a.entity_id, a.actor_user_id, a.actor_role, a.before_json, a.after_json,
                  a.reason, a.created_at, a.outlet_id, u.name AS actor_name, u.email AS actor_email
           FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
           WHERE a.restaurant_id = ? AND (a.outlet_id = ? OR a.outlet_id IS NULL)
             AND a.action IN ('approval.requested', 'auth.pin_override', 'auth.pin_failed')
           ORDER BY a.created_at DESC LIMIT 500`
        )
        .all(t.restaurantId, t.outletId) as {
        id: string;
        action: string;
        entity_type: string | null;
        entity_id: string | null;
        actor_user_id: string | null;
        actor_role: string | null;
        before_json: string | null;
        after_json: string | null;
        reason: string | null;
        created_at: string;
        outlet_id: string | null;
        actor_name: string | null;
        actor_email: string | null;
      }[];
      const userIds = new Set<string>();
      for (const row of rows) {
        if (row.after_json) {
          try {
            const parsed = JSON.parse(row.after_json) as { managerUserId?: string };
            if (parsed.managerUserId) userIds.add(parsed.managerUserId);
          } catch {}
        }
      }
      const managerNames = new Map<string, string>();
      if (userIds.size) {
        const users = c.db
          .prepare(`SELECT id, name FROM users WHERE id IN (${[...userIds].map(() => "?").join(",")})`)
          .all(...userIds) as { id: string; name: string }[];
        for (const u of users) managerNames.set(u.id, u.name);
      }
      const approvals = rows
        .map((row) => {
          const after = row.after_json ? (JSON.parse(row.after_json) as { managerUserId?: string }) : {};
          const reason = row.reason ?? "";
          const haystack = `${reason} ${row.entity_type ?? ""} ${row.entity_id ?? ""}`.toLowerCase();
          const kind = haystack.includes("reprint")
            ? "reprint"
            : haystack.includes("void")
              ? "void"
              : haystack.includes("discount")
                ? "discount"
                : "other";
          const status = row.action === "auth.pin_override" ? "approved" : row.action === "auth.pin_failed" ? "denied" : "pending";
          return {
            id: row.id,
            status,
            kind,
            action: row.action,
            entityType: row.entity_type,
            entityId: row.entity_id,
            actorUserId: row.actor_user_id,
            actorName: row.actor_name ?? row.actor_email ?? "Unknown",
            actorRole: row.actor_role,
            managerUserId: after.managerUserId ?? null,
            managerName: after.managerUserId ? managerNames.get(after.managerUserId) ?? null : null,
            reason: row.reason,
            requestedAt: row.created_at,
            createdAt: row.created_at,
            outletId: row.outlet_id,
          };
        })
        .filter((a) => {
          if (statusFilter !== "all" && a.status !== statusFilter) return false;
          if (kindFilter && a.kind !== kindFilter) return false;
          if (from && a.createdAt < new Date(from).toISOString()) return false;
          if (to && a.createdAt > new Date(to).toISOString()) return false;
          return true;
        });
      return { approvals, total: approvals.length };
    },
  },
  {
    method: "GET",
    path: "/audit",
    handler: async (c) => {
      const t = authorize(c, "audit.view");
      const filters = ["a.restaurant_id = ?"];
      const params: (string | number)[] = [t.restaurantId];
      if (c.query.get("action")) {
        filters.push("a.action LIKE ?");
        params.push(`${c.query.get("action")}%`);
      }
      if (c.query.get("entityType")) {
        filters.push("a.entity_type = ?");
        params.push(c.query.get("entityType")!);
      }
      if (c.query.get("from")) {
        filters.push("a.created_at >= ?");
        params.push(c.query.get("from")!);
      }
      return c.db
        .prepare(
          `SELECT a.*, u.name AS actor_name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
           WHERE ${filters.join(" AND ")} ORDER BY a.created_at DESC LIMIT 300`
        )
        .all(...params);
    },
  },
  {
    method: "GET",
    path: "/notifications",
    handler: async (c) => {
      const t = readTenant(c);
      return c.db
        .prepare(`SELECT * FROM notifications WHERE restaurant_id = ? AND (outlet_id = ? OR outlet_id IS NULL) ORDER BY created_at DESC LIMIT 100`)
        .all(t.restaurantId, t.outletId);
    },
  },
  {
    method: "PATCH",
    path: "/notifications/:id/read",
    handler: async (c) => {
      const auth = c.auth;
      if (!auth?.restaurantId) throw forbidden();
      c.db.prepare(`UPDATE notifications SET read_at = ? WHERE id = ? AND restaurant_id = ?`).run(nowIso(), c.params.id, auth.restaurantId);
      return { ok: true };
    },
  },
  {
    method: "POST",
    path: "/upload",
    raw: true,
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const ct = c.req.headers.get("content-type") || "";
      fs.mkdirSync(uploadsDir(), { recursive: true });
      let buf: Buffer;
      let ext = ".png";
      if (ct.includes("application/json")) {
        const parsed = JSON.parse(Buffer.from(c.rawBody || new ArrayBuffer(0)).toString("utf8")) as { filename?: string; dataBase64?: string };
        if (!parsed.dataBase64) throw badRequest("dataBase64 is required");
        buf = Buffer.from(parsed.dataBase64.replace(/^data:[^;]+;base64,/, ""), "base64");
        ext = path.extname(sanitizeFilename(parsed.filename || "image.png")).toLowerCase() || ".png";
      } else {
        buf = Buffer.from(c.rawBody || new ArrayBuffer(0));
        ext = ct.includes("jpeg") ? ".jpg" : ct.includes("webp") ? ".webp" : ct.includes("svg") ? ".svg" : ".png";
      }
      if (buf.length === 0) throw badRequest("Empty upload");
      if (buf.length > 3 * 1024 * 1024) throw badRequest("File too large (max 3 MB)");
      const safeExt = detectImageExt(buf);
      if (!safeExt) throw badRequest("Only PNG, JPEG, WEBP or GIF images can be uploaded");
      const name = `${newId()}${safeExt}`;
      fs.writeFileSync(path.join(uploadsDir(), name), buf);
      c.db
        .prepare(`INSERT INTO files (name, restaurant_id, outlet_id, uploaded_by, mime, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(name, t.restaurantId, t.outletId, t.userId, contentTypeFor(name), buf.length, nowIso());
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "file.uploaded",
        entityType: "file",
        entityId: name,
        after: { bytes: buf.length },
      });
      const sig = hmac(`file:${name}`);
      return { url: `/api/v1/files/${name}?sig=${sig}`, name, bytes: buf.length };
    },
  },
  {
    method: "GET",
    path: "/files/:name",
    handler: async (c) => {
      const auth = c.auth;
      if (!auth) throw forbidden("Not allowed to access this file");
      const name = sanitizeFilename(c.params.name);
      if (name !== c.params.name || name.includes("..")) throw badRequest("Invalid file name");
      const row = c.db.prepare(`SELECT name, restaurant_id FROM files WHERE name = ?`).get(name) as { name: string; restaurant_id: string } | undefined;
      if (!row) throw notFound("File not found");
      if (!auth.isPlatformAdmin && auth.restaurantId !== row.restaurant_id) throw forbidden("Not allowed to access this file");
      const sig = c.query.get("sig") || "";
      const expected = hmac(`file:${row.name}`);
      const a = Buffer.from(sig);
      const b = Buffer.from(expected);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw forbidden("Invalid file signature");
      const file = path.join(uploadsDir(), name);
      if (!fs.existsSync(file)) throw notFound("File not found");
      const data = fs.readFileSync(file);
      writeAudit(c.db, {
        restaurantId: row.restaurant_id,
        outletId: auth.outletId,
        actorUserId: auth.user.id,
        actorRole: auth.membership?.role ?? null,
        action: "file.accessed",
        entityType: "file",
        entityId: name,
      });
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          "content-type": contentTypeFor(name),
          "cache-control": "private, max-age=86400",
          "x-content-type-options": "nosniff",
          "content-disposition": `attachment; filename="${name}"`,
          "content-security-policy": "default-src 'none'; sandbox",
        },
      });
    },
  },
  {
    method: "GET",
    path: "/domains",
    handler: async (c) => {
      const t = readTenant(c);
      return c.db.prepare(`SELECT * FROM domains WHERE restaurant_id = ? ORDER BY created_at DESC`).all(t.restaurantId);
    },
  },
  {
    method: "POST",
    path: "/domains",
    handler: async (c) => {
      const t = authorize(c, "settings.manage");
      const body = z.object({ hostname: z.string().min(4).max(200).regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i, "Enter a valid hostname") }).parse(c.body);
      const hostname = body.hostname.trim().toLowerCase();
      const id = newId();
      c.db.prepare(`INSERT INTO domains (id, restaurant_id, hostname, verified, created_at) VALUES (?, ?, ?, 0, ?)`).run(id, t.restaurantId, hostname, nowIso());
      return c.db.prepare(`SELECT * FROM domains WHERE id = ?`).get(id);
    },
  },
  {
    method: "DELETE",
    path: "/domains/:id",
    handler: async (c) => {
      const t = authorize(c, "settings.manage");
      const res = c.db.prepare(`DELETE FROM domains WHERE id = ? AND restaurant_id = ?`).run(c.params.id, t.restaurantId);
      if (res.changes === 0) throw notFound("Domain not found");
      return { ok: true };
    },
  },
  {
    method: "POST",
    path: "/ai/menu-scan",
    raw: true,
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const { runMenuScan } = await import("../services/ai");
      const mime = (c.req.headers.get("content-type") || "image/jpeg").split(";")[0];
      const allowed = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
      const safeMime = allowed.includes(mime as (typeof allowed)[number]) ? (mime as (typeof allowed)[number]) : "image/jpeg";
      const bytes = Buffer.from(c.rawBody ?? new ArrayBuffer(0));
      if (!bytes.byteLength) throw badRequest("Upload a menu photo or PDF");
      return runMenuScan(c.db, t, { fileName: "menu-upload", mime: safeMime, dataBase64: bytes.toString("base64") });
    },
  },
  {
    method: "POST",
    path: "/ai/invoice-scan",
    raw: true,
    handler: async (c) => {
      const t = authorize(c, "inventory.manage");
      const { runPurchaseScan } = await import("../services/ai");
      const mime = (c.req.headers.get("content-type") || "image/jpeg").split(";")[0];
      const allowed = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
      const safeMime = allowed.includes(mime as (typeof allowed)[number]) ? (mime as (typeof allowed)[number]) : "image/jpeg";
      const bytes = Buffer.from(c.rawBody ?? new ArrayBuffer(0));
      if (!bytes.byteLength) throw badRequest("Upload an invoice photo or PDF");
      return runPurchaseScan(c.db, t, { fileName: "invoice-upload", mime: safeMime, dataBase64: bytes.toString("base64") });
    },
  },
  {
    method: "GET",
    path: "/ai/jobs",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      return c.db.prepare(`SELECT * FROM ai_jobs WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 50`).all(t.restaurantId);
    },
  },
  {
    method: "GET",
    path: "/backups",
    handler: async (c) => {
      requirePlatformAdmin(c);
      return c.db.prepare(`SELECT * FROM backups ORDER BY created_at DESC LIMIT 20`).all();
    },
  },
  {
    method: "POST",
    path: "/backups",
    handler: async (c) => {
      const auth = requirePlatformAdmin(c);
      fs.mkdirSync(backupsDir(), { recursive: true });
      const name = `backup-${new Date().toISOString().replace(/[:.]/g, "-")}.db`;
      const dest = path.join(backupsDir(), name);
      try {
        await c.db.backup(dest);
      } catch {
        const src = defaultDbPath();
        if (fs.existsSync(src)) fs.copyFileSync(src, dest);
        else fs.writeFileSync(dest, JSON.stringify({ exported_at: nowIso() }));
      }
      const size = fs.statSync(dest).size;
      const id = newId();
      const auditRestaurantId = auth.restaurantId ?? (c.db.prepare(`SELECT id FROM restaurants WHERE deleted_at IS NULL ORDER BY created_at ASC LIMIT 1`).get() as { id: string } | undefined)?.id;
      c.db.prepare(`INSERT INTO backups (id, restaurant_id, path, size_bytes, created_at) VALUES (?, ?, ?, ?, ?)`).run(id, auth.restaurantId ?? null, path.join("data", "backups", name), size, nowIso());
      if (auditRestaurantId) {
        writeAudit(c.db, {
          restaurantId: auditRestaurantId,
          outletId: auth.outletId,
          actorUserId: auth.user.id,
          actorRole: auth.membership?.role ?? "platform_admin",
          action: "system.backup",
          entityType: "backup",
          entityId: id,
          after: { path: dest, size },
        });
      }
      return c.db.prepare(`SELECT * FROM backups WHERE id = ?`).get(id);
    },
  },
  {
    method: "POST",
    path: "/invitations",
    handler: async (c) => {
      const t = authorize(c, "staff.manage");
      const body = z
        .object({
          phone: z.string().regex(/^\d{10}$/).optional(),
          email: z.string().email().optional(),
          role: z.enum(["owner", "manager", "cashier", "waiter", "kitchen"]),
          outletId: z.string().optional(),
        })
        .refine((v) => !!v.phone || !!v.email, "Phone or email is required")
        .parse(c.body);
      if (body.outletId) {
        const outlet = c.db.prepare(`SELECT id FROM outlets WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(body.outletId, t.restaurantId);
        if (!outlet) throw badRequest("Invalid outlet");
      }
      const token = randomToken(24);
      const id = newId();
      const ts = nowIso();
      const expiresAt = new Date(Date.now() + 7 * 86400_000).toISOString();
      c.db
        .prepare(
          `INSERT INTO invitations (id, restaurant_id, outlet_id, phone, email, role, token_hash, expires_at, invited_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, t.restaurantId, body.outletId ?? null, body.phone ?? null, body.email?.toLowerCase() ?? null, body.role, sha256(token), expiresAt, t.userId, ts, ts);
      writeAudit(c.db, {
        restaurantId: t.restaurantId,
        outletId: t.outletId,
        actorUserId: t.userId,
        actorRole: t.role,
        action: "staff.invited",
        entityType: "invitation",
        entityId: id,
        after: { role: body.role, phone: body.phone ?? null, email: body.email?.toLowerCase() ?? null },
      });
      return { id, token, expiresAt, role: body.role };
    },
  },
  {
    method: "GET",
    path: "/invitations",
    handler: async (c) => {
      const t = authorize(c, "staff.view");
      return c.db
        .prepare(
          `SELECT id, phone, email, role, outlet_id, expires_at, accepted_at, revoked_at, invited_by, created_at
           FROM invitations WHERE restaurant_id = ? ORDER BY created_at DESC`
        )
        .all(t.restaurantId);
    },
  },
  {
    method: "DELETE",
    path: "/invitations/:id",
    handler: async (c) => {
      const t = authorize(c, "staff.manage");
      const row = c.db.prepare(`SELECT id FROM invitations WHERE id = ? AND restaurant_id = ? AND accepted_at IS NULL`).get(c.params.id, t.restaurantId);
      if (!row) throw notFound("Invitation not found");
      c.db.prepare(`UPDATE invitations SET revoked_at = COALESCE(revoked_at, ?), updated_at = ? WHERE id = ?`).run(nowIso(), nowIso(), c.params.id);
      return { ok: true };
    },
  },
  {
    method: "POST",
    path: "/invitations/accept",
    auth: "public",
    handler: async (c) => {
      if (!rateLimit(c.db, `invite:ip:${clientIp(c.req)}`, 30, 60_000)) throw conflict("Too many attempts. Try again later.");
      const body = z
        .object({
          token: z.string().min(10),
          name: z.string().min(2).max(100).optional(),
          password: z.string().min(8).max(200).optional(),
        })
        .parse(c.body);
      return tx(c.db, () => {
        const inv = c.db
          .prepare(`SELECT * FROM invitations WHERE token_hash = ?`)
          .get(sha256(body.token)) as
          | { id: string; restaurant_id: string; outlet_id: string | null; phone: string | null; email: string | null; role: string; expires_at: string; accepted_at: string | null; revoked_at: string | null }
          | undefined;
        if (!inv || inv.revoked_at || inv.accepted_at) throw notFound("Invitation not found or already used");
        if (new Date(inv.expires_at).getTime() < Date.now()) throw badRequest("Invitation has expired");
        if (inv.outlet_id) {
          const outlet = c.db.prepare(`SELECT id FROM outlets WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(inv.outlet_id, inv.restaurant_id);
          if (!outlet) throw badRequest("Invitation outlet is no longer valid");
        }
        let user = inv.phone
          ? (c.db.prepare(`SELECT id FROM users WHERE phone = ?`).get(inv.phone) as { id: string } | undefined)
          : inv.email
            ? (c.db.prepare(`SELECT id FROM users WHERE email = ?`).get(inv.email) as { id: string } | undefined)
            : undefined;
        const ts = nowIso();
        let userId: string;
        if (user) {
          userId = user.id;
        } else {
          if (!body.name || !body.password) throw badRequest("Name and password are required to accept the invitation");
          userId = newId();
          c.db
            .prepare(`INSERT INTO users (id, name, email, phone, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run(userId, body.name.trim(), inv.email, inv.phone, hashSecret(body.password), ts, ts);
        }
        const existing = c.db.prepare(`SELECT id, active FROM memberships WHERE restaurant_id = ? AND user_id = ?`).get(inv.restaurant_id, userId) as
          | { id: string; active: number }
          | undefined;
        if (existing) {
          if (existing.active) throw conflict("This person is already on the staff");
          c.db.prepare(`UPDATE memberships SET role = ?, active = 1, updated_at = ? WHERE id = ?`).run(inv.role, ts, existing.id);
        } else {
          c.db
            .prepare(`INSERT INTO memberships (id, restaurant_id, user_id, role, override_json, created_at, updated_at) VALUES (?, ?, ?, ?, '{}', ?, ?)`)
            .run(newId(), inv.restaurant_id, userId, inv.role, ts, ts);
        }
        c.db.prepare(`UPDATE invitations SET accepted_at = ?, updated_at = ? WHERE id = ?`).run(ts, ts, inv.id);
        const outlet = inv.outlet_id
          ? { id: inv.outlet_id }
          : (c.db.prepare(`SELECT id FROM outlets WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY is_default DESC LIMIT 1`).get(inv.restaurant_id) as { id: string } | undefined);
        const session = createSession(c.db, userId, inv.restaurant_id, outlet?.id ?? null, {
          ip: c.req.headers.get("x-forwarded-for"),
          userAgent: c.req.headers.get("user-agent"),
        });
        writeAudit(c.db, {
          restaurantId: inv.restaurant_id,
          outletId: outlet?.id ?? null,
          actorUserId: userId,
          actorRole: inv.role,
          action: "staff.invitation_accepted",
          entityType: "invitation",
          entityId: inv.id,
        });
        const res = jsonResponse({ token: session.token, userId, restaurantId: inv.restaurant_id, outletId: outlet?.id ?? null, role: inv.role });
        res.headers.append("set-cookie", `${SESSION_COOKIE}=${encodeURIComponent(session.token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_DAYS * 86400}`);
        return res;
      });
    },
  },
  {
    method: "GET",
    path: "/sync/changes",
    handler: async (c) => {
      const t = authorize(c, "orders.view");
      const rawSince = c.query.get("since") ?? c.query.get("cursor") ?? "0";
      const since = Number(rawSince);
      if (!Number.isFinite(since) || since < 0) throw badRequest("since must be a non-negative integer");
      const { pullSyncChanges } = await import("../services/sync");
      return pullSyncChanges(c.db, t.restaurantId, t.outletId, { since, limit: Number(c.query.get("limit") || 200) });
    },
  },
  {
    method: "POST",
    path: "/sync/batch",
    handler: async (c) => {
      const t = authorize(c, "orders.create");
      const { applySyncBatch, syncBatchSchema } = await import("../services/sync");
      const body = syncBatchSchema.parse(c.body);
      const clientBatchId = body.batchId || c.req.headers.get("x-batch-id") || c.req.headers.get("idempotency-key");
      return applySyncBatch(c.db, t, body, clientBatchId);
    },
  },
];

// Exported for tests / potential reuse
export { verifySecret, asString };
