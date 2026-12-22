import type { AppContext } from "./api";
import { tenant } from "./api";
import { checkRestaurantWritable, verifyPinAndAuthorize, verifyManagerPin, type AuthContext, type MembershipRow, type OutletRow, type RestaurantRow } from "@/lib/auth";
import type { Action } from "@/lib/permissions";
import { forbidden } from "@/lib/errors";

export type TenantInfo = {
  auth: AuthContext;
  restaurantId: string;
  outletId: string;
  restaurant: RestaurantRow;
  membership: MembershipRow;
  role: string;
  userId: string;
  outlet: OutletRow | null;
};

export function getManagerPin(c: AppContext): string | null {
  const body = c.body as Record<string, unknown> | null;
  const fromBody = body && typeof body === "object" && !Array.isArray(body) ? body.managerPin : null;
  if (typeof fromBody === "string" || typeof fromBody === "number") return String(fromBody);
  return c.req.headers.get("x-manager-pin");
}

export function authorize(
  c: AppContext,
  action: Action,
  opts: { entityType?: string; entityId?: string; reason?: string; managerPin?: string | null } = {}
): TenantInfo {
  const t = tenant(c);
  checkRestaurantWritable(t.restaurant, c.req.method);
  const pin = opts.managerPin !== undefined ? opts.managerPin : getManagerPin(c);
  verifyPinAndAuthorize(c.db, t.auth, action, pin, {
    type: opts.entityType,
    id: opts.entityId,
    reason: opts.reason,
  });
  return { ...t, outlet: t.auth.outlet };
}

export function authorizeManagerPin(c: AppContext, reason: string, entity?: { type?: string; id?: string }): TenantInfo {
  const t = tenant(c);
  checkRestaurantWritable(t.restaurant, c.req.method);
  verifyManagerPin(c.db, t.auth, getManagerPin(c), entity, reason);
  return { ...t, outlet: t.auth.outlet };
}

export function requirePlatformAdmin(c: AppContext): AuthContext {
  const auth = c.auth;
  if (!auth || !auth.isPlatformAdmin) throw forbidden("Platform admin access required");
  return auth;
}

export function readTenant(c: AppContext): TenantInfo {
  const t = tenant(c);
  return { ...t, outlet: t.auth.outlet };
}

export function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

export function asInt(v: unknown, fallback = 0): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

export function asNumber(v: unknown, fallback = 0): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function asBool(v: unknown, fallback = false): boolean {
  if (typeof v === "boolean") return v;
  if (v === "true" || v === 1 || v === "1") return true;
  if (v === "false" || v === 0 || v === "0") return false;
  return fallback;
}
