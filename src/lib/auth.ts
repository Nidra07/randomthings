import { type DB, newId, nowIso } from "./db";
import { randomToken, sha256, verifySecret, hashSecret, signPayload, verifySignedPayload } from "./crypto";
import { type Action, type Perm, parseOverrides, permFor, isPlatformAction } from "./permissions";
import { ApiError, forbidden, pinRequired, unauthorized } from "./errors";
import { writeAudit } from "./audit";

export const SESSION_COOKIE = "ros_session";
export const SESSION_TTL_DAYS = 14;
export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCK_MINUTES = 15;

export type RestaurantRow = {
  id: string;
  name: string;
  slug: string;
  phone: string;
  email: string;
  gstin: string | null;
  fssai: string | null;
  address: string;
  city: string;
  state_code: string;
  pincode: string;
  timezone: string;
  currency: string;
  status: string;
};

export type OutletRow = {
  id: string;
  restaurant_id: string;
  name: string;
  address: string;
  city: string;
  state_code: string;
  pincode: string;
  timezone: string;
  gstin: string | null;
  phone: string;
  is_default: number;
};

export type MembershipRow = {
  id: string;
  restaurant_id: string;
  user_id: string;
  role: string;
  pin_hash: string | null;
  override_json: string;
  failed_pin_attempts: number;
  locked_until: string | null;
  active: number;
};

export type UserRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  is_platform_admin: number;
};

export type AuthContext = {
  sessionId: string;
  user: UserRow;
  membership: MembershipRow | null;
  restaurant: RestaurantRow | null;
  outlet: OutletRow | null;
  restaurantId: string | null;
  outletId: string | null;
  overrides: Record<string, Perm>;
  isPlatformAdmin: boolean;
  ip: string | null;
};

export function createSession(
  db: DB,
  userId: string,
  restaurantId: string | null,
  outletId: string | null,
  meta: { ip?: string | null; userAgent?: string | null } = {}
): { token: string; sessionId: string; expiresAt: string } {
  const token = randomToken(32);
  const sessionId = newId();
  const expires = new Date(Date.now() + SESSION_TTL_DAYS * 86400_000).toISOString();
  db.prepare(
    `INSERT INTO sessions (id, user_id, restaurant_id, outlet_id, token_hash, expires_at, ip, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(sessionId, userId, restaurantId, outletId, sha256(token), expires, meta.ip ?? null, meta.userAgent ?? null, nowIso());
  return { token, sessionId, expiresAt: expires };
}

export function getCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

export function extractToken(req: Request): string | null {
  const auth = req.headers.get("authorization");
  if (auth && auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return getCookie(req, SESSION_COOKIE);
}

export function authenticate(db: DB, req: Request, tokenOverride?: string | null): AuthContext | null {
  const token = tokenOverride ?? extractToken(req);
  if (!token) return null;
  const session = db
    .prepare(
      `SELECT s.id, s.user_id, s.restaurant_id, s.outlet_id, s.expires_at, s.revoked_at,
              u.name, u.email, u.phone, u.is_platform_admin
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(sha256(token)) as
    | {
        id: string;
        user_id: string;
        restaurant_id: string | null;
        outlet_id: string | null;
        expires_at: string;
        revoked_at: string | null;
        name: string;
        email: string | null;
        phone: string | null;
        is_platform_admin: number;
      }
    | undefined;
  if (!session) return null;
  if (session.revoked_at) return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) return null;

  const user: UserRow = {
    id: session.user_id,
    name: session.name,
    email: session.email,
    phone: session.phone,
    is_platform_admin: session.is_platform_admin,
  };

  let membership: MembershipRow | null = null;
  let restaurant: RestaurantRow | null = null;
  let outlet: OutletRow | null = null;
  let restaurantId = session.restaurant_id;
  let outletId = session.outlet_id;

  if (restaurantId) {
    membership =
      (db
        .prepare(`SELECT * FROM memberships WHERE restaurant_id = ? AND user_id = ? AND active = 1`)
        .get(restaurantId, user.id) as MembershipRow | undefined) ?? null;
    if (!membership) return null;
    restaurant =
      (db.prepare(`SELECT * FROM restaurants WHERE id = ? AND deleted_at IS NULL`).get(restaurantId) as
        | RestaurantRow
        | undefined) ?? null;
    if (!restaurant) return null;
    if (outletId) {
      outlet =
        (db.prepare(`SELECT * FROM outlets WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`).get(outletId, restaurantId) as
          | OutletRow
          | undefined) ?? null;
    }
    if (!outlet) {
      outlet =
        (db
          .prepare(`SELECT * FROM outlets WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY is_default DESC, created_at ASC LIMIT 1`)
          .get(restaurantId) as OutletRow | undefined) ?? null;
      outletId = outlet?.id ?? null;
    }
  }

  return {
    sessionId: session.id,
    user,
    membership,
    restaurant,
    outlet,
    restaurantId,
    outletId,
    overrides: membership ? parseOverrides(membership.override_json) : {},
    isPlatformAdmin: !!user.is_platform_admin,
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  };
}

export function requireAuth(db: DB, req: Request): AuthContext {
  const ctx = authenticate(db, req);
  if (!ctx) throw unauthorized();
  return ctx;
}

export function requireRestaurant(ctx: AuthContext): { restaurantId: string; outletId: string; restaurant: RestaurantRow; outlet: OutletRow | null; membership: MembershipRow } {
  if (!ctx.restaurantId || !ctx.membership || !ctx.restaurant) throw forbidden("No restaurant membership");
  if (!ctx.outletId) throw forbidden("No outlet available");
  return {
    restaurantId: ctx.restaurantId,
    outletId: ctx.outletId,
    restaurant: ctx.restaurant,
    outlet: ctx.outlet,
    membership: ctx.membership,
  };
}

export function checkRestaurantWritable(restaurant: RestaurantRow, method: string): void {
  if (restaurant.status === "suspended") {
    throw new ApiError(403, "restaurant_suspended", "This restaurant account is suspended. Contact support.");
  }
  if (restaurant.status === "read_only" && method !== "GET" && method !== "HEAD") {
    throw new ApiError(403, "read_only", "Account is in read-only mode. Renew the subscription to make changes.");
  }
}

export function verifyPinAndAuthorize(
  db: DB,
  ctx: AuthContext,
  action: Action,
  managerPin?: string | null,
  entity?: { type?: string; id?: string; reason?: string }
): void {
  const restaurantId = ctx.restaurantId;
  const role = ctx.membership?.role ?? "";
  const perm = isPlatformAction(action) ? "-" : permFor(role, action, ctx.overrides);
  if (perm === "Y") return;
  if (perm === "-") throw forbidden(`Your role is not allowed to perform ${action}`);
  verifyManagerPin(db, ctx, managerPin, entity, `Manager PIN approved: ${action}`);
}

export function verifyManagerPin(
  db: DB,
  ctx: AuthContext,
  managerPin?: string | null,
  entity?: { type?: string; id?: string; reason?: string },
  auditReason?: string
): void {
  const restaurantId = ctx.restaurantId;
  const role = ctx.membership?.role ?? "";
  if (!restaurantId) throw forbidden();
  if (!managerPin) {
    writeAudit(db, {
      restaurantId,
      outletId: ctx.outletId,
      actorUserId: ctx.user.id,
      actorRole: role,
      action: "approval.requested",
      entityType: entity?.type ?? "action",
      entityId: entity?.id ?? auditReason ?? "pin",
      reason: entity?.reason ?? auditReason ?? "Manager PIN approval requested",
      ip: ctx.ip,
    });
    throw pinRequired();
  }
  const now = Date.now();
  const managers = db
    .prepare(
      `SELECT * FROM memberships WHERE restaurant_id = ? AND active = 1 AND role IN ('owner','manager') AND pin_hash IS NOT NULL`
    )
    .all(restaurantId) as MembershipRow[];
  if (managers.length === 0) throw forbidden("No manager PIN is configured");

  const unlocked = managers.filter((m) => !m.locked_until || new Date(m.locked_until).getTime() <= now);
  const match = unlocked.find((m) => verifySecret(managerPin, m.pin_hash));
  if (match) {
    db.prepare(`UPDATE memberships SET failed_pin_attempts = 0, locked_until = NULL WHERE id = ?`).run(match.id);
    writeAudit(db, {
      restaurantId,
      outletId: ctx.outletId,
      actorUserId: ctx.user.id,
      actorRole: role,
      action: "auth.pin_override",
      entityType: entity?.type ?? "action",
      entityId: entity?.id ?? auditReason ?? "pin",
      after: { managerUserId: match.user_id, managerMembershipId: match.id, approvedAction: auditReason ?? null },
      reason: entity?.reason ?? auditReason ?? "Manager PIN approved",
      ip: ctx.ip,
    });
    return;
  }

  for (const m of unlocked) {
    const attempts = m.failed_pin_attempts + 1;
    const lockUntil = attempts >= PIN_MAX_ATTEMPTS ? new Date(now + PIN_LOCK_MINUTES * 60_000).toISOString() : null;
    db.prepare(`UPDATE memberships SET failed_pin_attempts = ?, locked_until = ? WHERE id = ?`).run(
      attempts,
      lockUntil,
      m.id
    );
  }
  writeAudit(db, {
    restaurantId,
    outletId: ctx.outletId,
    actorUserId: ctx.user.id,
    actorRole: role,
    action: "auth.pin_failed",
    entityType: entity?.type ?? "action",
    entityId: entity?.id ?? auditReason ?? "pin",
    reason: entity?.reason ?? auditReason ?? "Manager PIN rejected",
    ip: ctx.ip,
  });
  if (unlocked.length === 0) {
    throw new ApiError(423, "pin_locked", "Manager PIN is locked after too many failed attempts. Try again later.");
  }
  throw new ApiError(403, "invalid_pin", "Invalid manager PIN");
}

export type DinerTokenPayload = { outletId: string; tableId?: string | null; exp: number };

export function issueDinerToken(outletId: string, tableId?: string | null, ttlMinutes = 240): string {
  return signPayload({ outletId, tableId: tableId ?? null, exp: Date.now() + ttlMinutes * 60_000 });
}

export function readDinerToken(token: string | null | undefined): DinerTokenPayload {
  if (!token) throw unauthorized("Diner session required");
  const payload = verifySignedPayload<DinerTokenPayload>(token);
  if (!payload || !payload.outletId) throw unauthorized("Diner session expired");
  return payload;
}

export function ensurePinHash(pin: string): string {
  if (!/^\d{4,8}$/.test(pin)) throw new ApiError(400, "bad_request", "PIN must be 4 to 8 digits");
  return hashSecret(pin);
}
