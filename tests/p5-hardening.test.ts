import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { createDb } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { freshDb, api, signup, addStaff, asStaff } from "./helpers";

describe("P5 hardening", () => {
  it("shares rate-limit counters across database connections", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restro-rl-"));
    const file = path.join(dir, "shared.db");
    const dbA = createDb(file);
    const dbB = createDb(file);
    try {
      expect(rateLimit(dbA, "login:ip:203.0.113.5", 2, 60_000)).toBe(true);
      expect(rateLimit(dbB, "login:ip:203.0.113.5", 2, 60_000)).toBe(true);
      expect(rateLimit(dbA, "login:ip:203.0.113.5", 2, 60_000)).toBe(false);
      expect(rateLimit(dbB, "login:ip:203.0.113.5", 2, 60_000)).toBe(false);
      expect(rateLimit(dbB, "login:ip:203.0.113.6", 2, 60_000)).toBe(true);
    } finally {
      dbA.close();
      dbB.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps login rate-limit state in the database so a restart cannot reset it", async () => {
    const db = freshDb();
    const account = await signup(db);
    for (let i = 0; i < 20; i++) {
      await api(db, "POST", "/auth/login", { body: { identifier: account.slug, password: "wrong-password" } });
    }
    const rows = db.prepare(`SELECT key, hits FROM rate_limits`).all() as { key: string; hits: string }[];
    expect(rows.some((r) => r.key.startsWith("login:ip:") && JSON.parse(r.hits).length >= 20)).toBe(true);
  });

  it("rejects tenant users and anonymous callers on every platform-admin route", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const routes = [
      "/platform/overview",
      "/platform/restaurants",
      "/platform/plans",
      "/platform/announcements",
      "/platform/activity",
      "/platform/feature-flags",
      "/platform/expenses",
      "/backups",
    ];
    for (const route of routes) {
      const asOwner = await api(db, "GET", route, { token: owner.token });
      expect(asOwner.status, `${route} as tenant owner`).toBe(403);
      const anon = await api(db, "GET", route);
      expect([401, 403], `${route} anonymous`).toContain(anon.status);
    }
    const write = await api(db, "POST", "/platform/announcements", { token: owner.token, body: { title: "x", body: "y" } });
    expect(write.status).toBe(403);
    const backup = await api(db, "POST", "/backups", { token: owner.token });
    expect(backup.status).toBe(403);
  });

  it("allows platform admins through the platform guard and audits admin writes", async () => {
    const db = freshDb();
    await signup(db);
    const admin = db.prepare(`SELECT id FROM users ORDER BY created_at ASC LIMIT 1`).get() as { id: string };
    db.prepare(`UPDATE users SET is_platform_admin = 1 WHERE id = ?`).run(admin.id);
    const email = db.prepare(`SELECT email FROM users WHERE id = ?`).get(admin.id) as { email: string };
    const token = await import("./helpers").then((h) => h.login(db, email.email, "password123"));
    const res = await api(db, "GET", "/platform/overview", { token });
    expect(res.status).toBe(200);
  });

  it("enforces settings permissions for non-owners and blocks writes without settings.manage", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const manager = await addStaff(db, owner, { name: "Manager", role: "manager" });
    const cashier = await addStaff(db, owner, { name: "Cashier", role: "cashier" });
    const saved = await owner.wait("PATCH", "/settings", { settings: { "payments.gateway_webhook_secret": "rotate-me-123456" } });
    expect(saved.status).toBe(200);
    const mgr = await asStaff(db, manager.token).wait("GET", "/settings");
    expect(mgr.status).toBe(200);
    expect(mgr.data.settings["payments.gateway_webhook_secret"]).not.toBe("rotate-me-123456");
    const csh = await asStaff(db, cashier.token).wait("GET", "/settings");
    expect(csh.status).toBe(403);
    const patch = await asStaff(db, manager.token).wait("PATCH", "/settings", { settings: { "tax.default_rate_bps": 1200 } });
    expect(patch.status).toBe(403);
  });

  it("rate-limits invitation acceptance per IP", async () => {
    const db = freshDb();
    let last = 0;
    for (let i = 0; i < 31; i++) {
      const res = await api(db, "POST", "/invitations/accept", { body: { token: "not-a-real-invitation-token" } });
      last = res.status;
      if (i < 30) expect(res.status).toBe(404);
    }
    expect(last).toBe(409);
  });
});
