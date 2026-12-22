import crypto from "node:crypto";
import { z } from "zod";
import { newId, nowIso } from "@/lib/db";
import { badRequest, conflict, forbidden, notFound, unauthorized } from "@/lib/errors";
import { hashSecret, verifySecret, sha256, randomToken, encryptSecret, decryptSecret } from "@/lib/crypto";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import {
  SESSION_COOKIE,
  SESSION_TTL_DAYS,
  createSession,
  ensurePinHash,
  extractToken,
  authenticate,
  type MembershipRow,
} from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { ACTIONS, permFor, parseOverrides } from "@/lib/permissions";
import { jsonResponse } from "../api";
import type { Route } from "../router";
import { mustAuth, tenant } from "../api";
import { createRestaurantAccount } from "../services/restaurant";
import { generateTotpSecret, verifyTotp, otpauthUrl } from "@/lib/totp";

const secureCookieAttr = process.env.COOKIE_SECURE === "1" ? "; Secure" : "";

function withSessionCookie(data: unknown, token: string, status = 200): Response {
  const res = jsonResponse(data, status);
  res.headers.append(
    "set-cookie",
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax${secureCookieAttr}; Max-Age=${SESSION_TTL_DAYS * 86400}`
  );
  return res;
}

const signupSchema = z.object({
  restaurantName: z.string().min(2).max(120),
  ownerName: z.string().min(2).max(120),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().regex(/^\d{10}$/, "10-digit phone required"),
  password: z.string().min(8).max(200),
  city: z.string().max(80).optional(),
  stateCode: z.string().max(4).optional(),
  gstin: z.string().max(20).optional(),
  address: z.string().max(300).optional(),
  pincode: z.string().max(10).optional(),
  planCode: z.string().max(30).optional(),
});

const loginSchema = z.object({
  identifier: z.string().min(3),
  password: z.string().min(1),
  restaurantId: z.string().optional(),
  totpCode: z.string().max(10).optional(),
  recoveryCode: z.string().max(64).optional(),
});

function auditOtpFailure(db: import("@/lib/db").DB, phone: string, reason: string): void {
  const row = db
    .prepare(
      `SELECT u.id, m.restaurant_id, m.role FROM users u
       JOIN memberships m ON m.user_id = u.id AND m.active = 1
       WHERE u.phone = ? AND u.deleted_at IS NULL ORDER BY m.created_at ASC LIMIT 1`
    )
    .get(phone) as { id: string; restaurant_id: string; role: string } | undefined;
  if (!row) return;
  writeAudit(db, {
    restaurantId: row.restaurant_id,
    actorUserId: row.id,
    actorRole: row.role,
    action: "auth.otp_failed",
    entityType: "user",
    entityId: row.id,
    after: { reason },
  });
}

function membershipSummary(db: import("@/lib/db").DB, m: MembershipRow) {
  const r = db.prepare(`SELECT id, name, slug, status FROM restaurants WHERE id = ? AND deleted_at IS NULL`).get(m.restaurant_id);
  const outlets = db.prepare(`SELECT id, name, is_default FROM outlets WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY is_default DESC`).all(m.restaurant_id);
  return { ...m, pin_hash: undefined, restaurant: r, outlets, overrides: parseOverrides(m.override_json) };
}

export const authRoutes: Route[] = [
  {
    method: "POST",
    path: "/auth/signup",
    auth: "public",
    handler: async (c) => {
      const input = signupSchema.parse(c.body);
      const account = createRestaurantAccount(c.db, {
        restaurantName: input.restaurantName,
        ownerName: input.ownerName,
        email: input.email || undefined,
        phone: input.phone,
        password: input.password,
        city: input.city,
        stateCode: input.stateCode,
        gstin: input.gstin,
        address: input.address,
        pincode: input.pincode,
        planCode: input.planCode,
      });
      const session = createSession(c.db, account.userId, account.restaurantId, account.outletId, {
        ip: c.req.headers.get("x-forwarded-for"),
        userAgent: c.req.headers.get("user-agent"),
      });
      const restaurant = c.db.prepare(`SELECT * FROM restaurants WHERE id = ?`).get(account.restaurantId);
      const outlet = c.db.prepare(`SELECT * FROM outlets WHERE id = ?`).get(account.outletId);
      const user = c.db.prepare(`SELECT id, name, email, phone, is_platform_admin FROM users WHERE id = ?`).get(account.userId);
      return withSessionCookie(
        {
          token: session.token,
          user,
          restaurant,
          outlet,
          slug: account.slug,
          message: "Restaurant created. Set your manager PIN in Settings.",
        },
        session.token,
        201
      );
    },
  },
  {
    method: "POST",
    path: "/auth/login",
    auth: "public",
    handler: async (c) => {
      const input = loginSchema.parse(c.body);
      const ip = clientIp(c.req);
      if (!rateLimit(c.db, `login:ip:${ip}`, 100, 60_000)) throw conflict("Too many login attempts. Try again later.");
      if (!rateLimit(c.db, `login:id:${input.identifier.trim().toLowerCase()}`, 20, 60_000)) {
        throw conflict("Too many login attempts. Try again later.");
      }
      const user = c.db
        .prepare(`SELECT * FROM users WHERE (email = ? OR phone = ?) AND deleted_at IS NULL`)
        .get(input.identifier.trim().toLowerCase(), input.identifier.trim()) as
        | { id: string; name: string; email: string | null; phone: string | null; password_hash: string; is_platform_admin: number; two_factor_enabled: number; two_factor_secret: string | null }
        | undefined;
      if (!user || !verifySecret(input.password, user.password_hash)) {
        if (user) {
          const m = c.db
            .prepare(`SELECT restaurant_id, id, role FROM memberships WHERE user_id = ? AND active = 1 ORDER BY created_at ASC LIMIT 1`)
            .get(user.id) as { restaurant_id: string; id: string; role: string } | undefined;
          if (m) {
            writeAudit(c.db, {
              restaurantId: m.restaurant_id,
              actorUserId: user.id,
              actorRole: m.role,
              action: "auth.login_failed",
              entityType: "user",
              entityId: user.id,
              after: { ip, reason: "invalid_credentials" },
            });
          }
        }
        throw unauthorized("Invalid credentials");
      }
      if (user.two_factor_enabled) {
        let ok = false;
        if (input.recoveryCode) {
          const hash = sha256(input.recoveryCode.trim().toUpperCase());
          const rc = c.db
            .prepare(`SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL AND restaurant_id IS NULL`)
            .get(user.id, hash) as { id: string } | undefined;
          if (rc) {
            c.db.prepare(`UPDATE recovery_codes SET used_at = ?, updated_at = ? WHERE id = ?`).run(nowIso(), nowIso(), rc.id);
            ok = true;
          }
        } else if (input.totpCode && user.two_factor_secret) {
          const storedSecret = decryptSecret(user.two_factor_secret, "totp");
          ok = !!storedSecret && verifyTotp(storedSecret, input.totpCode.trim());
        }
        if (!ok) throw unauthorized("Two-factor code required");
      }
      const memberships = c.db
        .prepare(`SELECT * FROM memberships WHERE user_id = ? AND active = 1 ORDER BY created_at ASC`)
        .all(user.id) as MembershipRow[];
      let membership: MembershipRow | undefined;
      if (input.restaurantId) {
        membership = memberships.find((m) => m.restaurant_id === input.restaurantId);
      } else {
        membership = memberships[0];
      }
      if (!membership && !user.is_platform_admin) {
        throw forbidden("No active restaurant membership for this account");
      }
      let outletId: string | null = null;
      if (membership) {
        const outlet = c.db
          .prepare(`SELECT id FROM outlets WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY is_default DESC LIMIT 1`)
          .get(membership.restaurant_id) as { id: string } | undefined;
        outletId = outlet?.id ?? null;
      }
      const session = createSession(c.db, user.id, membership?.restaurant_id ?? null, outletId, {
        ip: c.req.headers.get("x-forwarded-for"),
        userAgent: c.req.headers.get("user-agent"),
      });
      if (membership) {
        writeAudit(c.db, {
          restaurantId: membership.restaurant_id,
          outletId,
          actorUserId: user.id,
          actorRole: membership.role,
          action: "auth.login",
          entityType: "user",
          entityId: user.id,
        });
      }
      const safeMemberships = memberships.map((m) => membershipSummary(c.db, m));
      return withSessionCookie(
        {
          token: session.token,
          user: { id: user.id, name: user.name, email: user.email, phone: user.phone, is_platform_admin: user.is_platform_admin },
          memberships: safeMemberships,
          activeMembership: membership ? safeMemberships.find((m) => m.id === membership!.id) : null,
          outletId,
        },
        session.token
      );
    },
  },
  {
    method: "POST",
    path: "/auth/logout",
    handler: async (c) => {
      const auth = mustAuth(c);
      c.db.prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ?`).run(nowIso(), auth.sessionId);
      const res = jsonResponse({ ok: true });
      res.headers.append("set-cookie", `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax${secureCookieAttr}; Max-Age=0`);
      return res;
    },
  },
  {
    method: "GET",
    path: "/auth/me",
    handler: async (c) => {
      const auth = mustAuth(c);
      const memberships = c.db
        .prepare(`SELECT * FROM memberships WHERE user_id = ? AND active = 1 ORDER BY created_at ASC`)
        .all(auth.user.id) as MembershipRow[];
      const safe = memberships.map((m) => membershipSummary(c.db, m));
      const perms: Record<string, string> = {};
      if (auth.membership) {
        for (const a of ACTIONS) perms[a] = permFor(auth.membership.role, a, auth.overrides);
      }
      return {
        user: auth.user,
        memberships: safe,
        restaurant: auth.restaurant,
        outlet: auth.outlet,
        outletId: auth.outletId,
        role: auth.membership?.role ?? (auth.isPlatformAdmin ? "platform_admin" : null),
        permissions: perms,
        overrides: auth.overrides,
        isPlatformAdmin: auth.isPlatformAdmin,
        hasPin: !!auth.membership?.pin_hash,
      };
    },
  },
  {
    method: "POST",
    path: "/auth/switch-outlet",
    handler: async (c) => {
      const auth = mustAuth(c);
      const body = c.body as { outletId?: string };
      if (!auth.restaurantId) throw forbidden();
      const outlet = c.db
        .prepare(`SELECT * FROM outlets WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`)
        .get(body.outletId, auth.restaurantId);
      if (!outlet) throw notFound("Outlet not found");
      c.db.prepare(`UPDATE sessions SET outlet_id = ? WHERE id = ?`).run(body.outletId as string, auth.sessionId);
      return { ok: true, outletId: body.outletId };
    },
  },
  {
    method: "POST",
    path: "/auth/switch-restaurant",
    handler: async (c) => {
      const auth = mustAuth(c);
      const body = c.body as { restaurantId?: string };
      const membership = c.db
        .prepare(`SELECT * FROM memberships WHERE user_id = ? AND restaurant_id = ? AND active = 1`)
        .get(auth.user.id, body.restaurantId);
      if (!membership) throw forbidden("No access to that restaurant");
      const outlet = c.db
        .prepare(`SELECT id FROM outlets WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY is_default DESC LIMIT 1`)
        .get(body.restaurantId) as { id: string } | undefined;
      c.db.prepare(`UPDATE sessions SET restaurant_id = ?, outlet_id = ? WHERE id = ?`).run(
        body.restaurantId as string,
        outlet?.id ?? null,
        auth.sessionId
      );
      return { ok: true, restaurantId: body.restaurantId, outletId: outlet?.id ?? null };
    },
  },
  {
    method: "POST",
    path: "/auth/change-password",
    handler: async (c) => {
      const auth = mustAuth(c);
      const body = c.body as { currentPassword?: string; newPassword?: string };
      const user = c.db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(auth.user.id) as { password_hash: string };
      if (!verifySecret(body.currentPassword || "", user.password_hash)) throw unauthorized("Current password is incorrect");
      if (!body.newPassword || body.newPassword.length < 8) throw badRequest("New password must be at least 8 characters");
      c.db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(hashSecret(body.newPassword), nowIso(), auth.user.id);
      c.db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL`).run(
        nowIso(),
        auth.user.id,
        auth.sessionId
      );
      return { ok: true };
    },
  },
  {
    method: "GET",
    path: "/auth/sessions",
    handler: async (c) => {
      const auth = mustAuth(c);
      const rows = c.db
        .prepare(
          `SELECT id, restaurant_id, outlet_id, created_at, expires_at, revoked_at, ip, user_agent FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`
        )
        .all(auth.user.id);
      return { sessions: rows, current: auth.sessionId };
    },
  },
  {
    method: "DELETE",
    path: "/auth/sessions/:id",
    handler: async (c) => {
      const auth = mustAuth(c);
      c.db.prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`).run(
        nowIso(),
        c.params.id,
        auth.user.id
      );
      return { ok: true };
    },
  },
  {
    method: "POST",
    path: "/auth/pin",
    handler: async (c) => {
      const auth = mustAuth(c);
      if (!auth.membership || !["owner", "manager"].includes(auth.membership.role)) {
        throw forbidden("Only owners and managers can set a manager PIN");
      }
      const body = c.body as { pin?: string; currentPassword?: string };
      const user = c.db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(auth.user.id) as { password_hash: string };
      if (body.currentPassword !== undefined && !verifySecret(body.currentPassword, user.password_hash)) {
        throw unauthorized("Current password is incorrect");
      }
      const hash = ensurePinHash(String(body.pin || ""));
      c.db.prepare(`UPDATE memberships SET pin_hash = ?, failed_pin_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?`).run(
        hash,
        nowIso(),
        auth.membership.id
      );
      writeAudit(c.db, {
        restaurantId: auth.restaurantId!,
        outletId: auth.outletId,
        actorUserId: auth.user.id,
        actorRole: auth.membership.role,
        action: "auth.pin_set",
        entityType: "membership",
        entityId: auth.membership.id,
      });
      return { ok: true };
    },
  },
  {
    method: "POST",
    path: "/auth/otp/request",
    auth: "public",
    handler: async (c) => {
      const body = c.body as { phone?: string; purpose?: string };
      const phone = (body.phone || "").trim();
      if (!/^\d{10}$/.test(phone)) throw badRequest("Enter a 10-digit phone number");
      const recent = c.db
        .prepare(`SELECT created_at FROM otp_codes WHERE phone = ? AND purpose = 'signin' ORDER BY created_at DESC LIMIT 1`)
        .get(phone) as { created_at: string } | undefined;
      if (recent && Date.now() - new Date(recent.created_at).getTime() < 30_000) {
        throw conflict("Please wait before requesting another code");
      }
      if (!rateLimit(c.db, `otp:phone:${phone}`, 5, 10 * 60_000)) throw conflict("Too many code requests for this number. Try again later.");
      if (!rateLimit(c.db, `otp:ip:${clientIp(c.req)}`, 30, 60_000)) throw conflict("Too many requests. Try again later.");
      const code = String(crypto.randomInt(100000, 1000000));
      c.db.prepare(
        `INSERT INTO otp_codes (id, phone, code_hash, purpose, expires_at, created_at) VALUES (?, ?, ?, 'signin', ?, ?)`
      ).run(newId(), phone, sha256(code), new Date(Date.now() + 5 * 60_000).toISOString(), nowIso());
      if (process.env.NODE_ENV === "production") {
        return { sent: true, expiresInSeconds: 300 };
      }
      // Local/dev mode: no SMS gateway is connected, so the code is returned for development use.
      return { sent: true, localMode: true, devCode: code, expiresInSeconds: 300 };
    },
  },
  {
    method: "POST",
    path: "/auth/otp/verify",
    auth: "public",
    handler: async (c) => {
      const body = c.body as { phone?: string; code?: string; totpCode?: string; recoveryCode?: string };
      const phone = (body.phone || "").trim();
      if (!rateLimit(c.db, `otpverify:ip:${clientIp(c.req)}`, 30, 60_000)) throw conflict("Too many attempts. Try again later.");
      if (!rateLimit(c.db, `otpverify:phone:${phone}`, 10, 60_000)) throw conflict("Too many attempts. Try again later.");
      const row = c.db
        .prepare(`SELECT * FROM otp_codes WHERE phone = ? AND purpose = 'signin' AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1`)
        .get(phone) as { id: string; code_hash: string; expires_at: string; attempts: number } | undefined;
      if (!row) throw badRequest("Request a code first");
      if (new Date(row.expires_at).getTime() < Date.now()) throw badRequest("Code has expired");
      if (row.attempts >= 5) throw badRequest("Too many attempts. Request a new code.");
      if (sha256(String(body.code || "")) !== row.code_hash) {
        c.db.prepare(`UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?`).run(row.id);
        auditOtpFailure(c.db, phone, "invalid_code");
        throw badRequest("Incorrect code");
      }
      const user = c.db
        .prepare(`SELECT id, name, email, phone, two_factor_enabled, two_factor_secret FROM users WHERE phone = ? AND deleted_at IS NULL`)
        .get(phone) as
        | { id: string; name: string; email: string | null; phone: string; two_factor_enabled: number; two_factor_secret: string | null }
        | undefined;
      if (user?.two_factor_enabled) {
        let ok = false;
        if (body.recoveryCode) {
          const hash = sha256(body.recoveryCode.trim().toUpperCase());
          const rc = c.db
            .prepare(`SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL AND restaurant_id IS NULL`)
            .get(user.id, hash) as { id: string } | undefined;
          if (rc) {
            c.db.prepare(`UPDATE recovery_codes SET used_at = ?, updated_at = ? WHERE id = ?`).run(nowIso(), nowIso(), rc.id);
            ok = true;
          }
        } else if (body.totpCode && user.two_factor_secret) {
          const storedSecret = decryptSecret(user.two_factor_secret, "totp");
          ok = !!storedSecret && verifyTotp(storedSecret, body.totpCode.trim());
        }
        if (!ok) {
          auditOtpFailure(c.db, phone, "two_factor_required");
          throw unauthorized("Two-factor code required");
        }
      }
      c.db.prepare(`UPDATE otp_codes SET consumed_at = ? WHERE id = ?`).run(nowIso(), row.id);
      if (!user) return { verified: true, needsSignup: true, phone };
      const membership = c.db
        .prepare(`SELECT * FROM memberships WHERE user_id = ? AND active = 1 ORDER BY created_at ASC LIMIT 1`)
        .get(user.id) as MembershipRow | undefined;
      if (!membership) return { verified: true, needsSignup: true, phone };
      const outlet = c.db
        .prepare(`SELECT id FROM outlets WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY is_default DESC LIMIT 1`)
        .get(membership.restaurant_id) as { id: string } | undefined;
      const session = createSession(c.db, user.id, membership.restaurant_id, outlet?.id ?? null);
      return withSessionCookie(
        {
          verified: true,
          token: session.token,
          user,
          memberships: [membershipSummary(c.db, membership)],
        },
        session.token
      );
    },
  },
  {
    method: "POST",
    path: "/auth/2fa/setup",
    handler: async (c) => {
      const auth = mustAuth(c);
      const secret = generateTotpSecret();
      const ts = nowIso();
      const recoveryCodes: string[] = [];
      for (let i = 0; i < 8; i++) {
        const code = randomToken(4).toUpperCase();
        recoveryCodes.push(code);
        c.db
          .prepare(`INSERT INTO recovery_codes (id, user_id, restaurant_id, code_hash, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?)`)
          .run(newId(), auth.user.id, sha256(code), ts, ts);
      }
      c.db.prepare(`UPDATE users SET two_factor_secret = ?, two_factor_enabled = 0, updated_at = ? WHERE id = ?`).run(encryptSecret(secret, "totp"), ts, auth.user.id);
      return {
        secret,
        otpauthUrl: otpauthUrl("ML AI Resto", auth.user.email || auth.user.phone || auth.user.id, secret),
        recoveryCodes,
      };
    },
  },
  {
    method: "POST",
    path: "/auth/2fa/enable",
    handler: async (c) => {
      const auth = mustAuth(c);
      const body = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(c.body);
      const user = c.db.prepare(`SELECT two_factor_secret FROM users WHERE id = ?`).get(auth.user.id) as { two_factor_secret: string | null } | undefined;
      if (!user?.two_factor_secret) throw badRequest("Run 2FA setup first");
      const storedSecret = decryptSecret(user.two_factor_secret, "totp");
      if (!storedSecret || !verifyTotp(storedSecret, body.code)) throw unauthorized("Invalid authentication code");
      const ts = nowIso();
      c.db.prepare(`UPDATE users SET two_factor_enabled = 1, updated_at = ? WHERE id = ?`).run(ts, auth.user.id);
      if (auth.restaurantId) {
        writeAudit(c.db, {
          restaurantId: auth.restaurantId,
          outletId: auth.outletId,
          actorUserId: auth.user.id,
          actorRole: auth.membership?.role,
          action: "auth.2fa_enabled",
          entityType: "user",
          entityId: auth.user.id,
        });
      }
      return { enabled: true };
    },
  },
  {
    method: "POST",
    path: "/auth/2fa/disable",
    handler: async (c) => {
      const auth = mustAuth(c);
      const body = z.object({ password: z.string().min(1) }).parse(c.body);
      const user = c.db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(auth.user.id) as { password_hash: string } | undefined;
      if (!user || !verifySecret(body.password, user.password_hash)) throw unauthorized("Current password is incorrect");
      const ts = nowIso();
      c.db.prepare(`UPDATE users SET two_factor_enabled = 0, two_factor_secret = NULL, updated_at = ? WHERE id = ?`).run(ts, auth.user.id);
      c.db.prepare(`DELETE FROM recovery_codes WHERE user_id = ?`).run(auth.user.id);
      if (auth.restaurantId) {
        writeAudit(c.db, {
          restaurantId: auth.restaurantId,
          outletId: auth.outletId,
          actorUserId: auth.user.id,
          actorRole: auth.membership?.role,
          action: "auth.2fa_disabled",
          entityType: "user",
          entityId: auth.user.id,
        });
      }
      return { enabled: false };
    },
  },
  {
    method: "GET",
    path: "/health",
    auth: "public",
    handler: async () => ({ ok: true, time: nowIso(), tokenSample: randomToken(4).length }),
  },
];
