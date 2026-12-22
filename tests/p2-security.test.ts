import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { freshDb, api, signup, addStaff, asStaff, createMenuItem } from "./helpers";
import { totpCode } from "@/lib/totp";

describe("P2 security regressions", () => {
  it("settings redacts secret keys from non-owners and blocks roles without settings.manage", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const patched = await owner.wait("PATCH", "/settings", { settings: { "payments.gateway_webhook_secret": "whsec_test_123456" } });
    expect(patched.status).toBe(200);
    expect(patched.data.settings["payments.gateway_webhook_secret"]).toBe("whsec_test_123456");

    const cashier = await addStaff(db, owner, { name: "Cashier", role: "cashier" });
    expect((await asStaff(db, cashier.token).wait("GET", "/settings")).status).toBe(403);

    const manager = await addStaff(db, owner, { name: "Manager", role: "manager" });
    const masked = await asStaff(db, manager.token).wait("GET", "/settings");
    expect(masked.status).toBe(200);
    expect(masked.data.settings["payments.gateway_webhook_secret"]).toBe("********");
  });

  it("OTP sign-in requires a 2FA code when 2FA is enabled", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const setup = await owner.wait("POST", "/auth/2fa/setup");
    expect(setup.status).toBe(200);
    const enabled = await owner.wait("POST", "/auth/2fa/enable", { code: totpCode(setup.data.secret) });
    expect(enabled.status).toBe(200);
    const phone = (db.prepare(`SELECT phone FROM users WHERE id = ?`).get(owner.userId) as { phone: string }).phone;

    const req = await api(db, "POST", "/auth/otp/request", { body: { phone } });
    expect(req.status).toBe(200);
    expect(req.data.devCode).toMatch(/^\d{6}$/);

    const no2fa = await api(db, "POST", "/auth/otp/verify", { body: { phone, code: req.data.devCode } });
    expect(no2fa.status).toBe(401);

    const with2fa = await api(db, "POST", "/auth/otp/verify", {
      body: { phone, code: req.data.devCode, totpCode: totpCode(setup.data.secret) },
    });
    expect(with2fa.status).toBe(200);
    expect(with2fa.data.token).toBeTruthy();
  });

  it("rejects SVG/HTML uploads and serves raster uploads with safe headers", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const svg = await api(db, "POST", "/upload", {
      token: owner.token,
      rawBody: `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`,
      headers: { "content-type": "image/svg+xml" },
    });
    expect(svg.status).toBe(400);

    const png = Buffer.from(
      "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082",
      "hex"
    );
    const up = await api(db, "POST", "/upload", {
      token: owner.token,
      rawBody: JSON.stringify({ filename: "a.svg", dataBase64: png.toString("base64") }),
      headers: { "content-type": "application/json" },
    });
    expect(up.status).toBe(200);
    expect(up.data.name).toMatch(/\.png$/);
    try {
      expect(up.data.url).toContain("?sig=");
      const unsigned = await api(db, "GET", `/files/${up.data.name}`);
      expect(unsigned.status).toBe(401);
      const noSig = await api(db, "GET", `/files/${up.data.name}`, { token: owner.token });
      expect(noSig.status).toBe(403);
      const signedPath = String(up.data.url).replace(/^\/api\/v1/, "");
      const fetched = await api(db, "GET", signedPath, { token: owner.token });
      expect(fetched.status).toBe(200);
      expect(fetched.res.headers.get("content-type")).toBe("image/png");
      expect(fetched.res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(fetched.res.headers.get("content-disposition")).toMatch(/^attachment;/);
      const otherTenant = await signup(db);
      const crossTenant = await api(db, "GET", signedPath, { token: otherTenant.token });
      expect(crossTenant.status).toBe(403);
      const tampered = await api(db, "GET", `/files/${up.data.name}?sig=deadbeef`, { token: owner.token });
      expect(tampered.status).toBe(403);
    } finally {
      fs.rmSync(path.join(process.cwd(), "data", "uploads", up.data.name), { force: true });
    }
  });

  it("restricts backups to platform admins", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const manager = await addStaff(db, owner, { name: "Manager", role: "manager" });
    expect((await asStaff(db, manager.token).wait("GET", "/backups")).status).toBe(403);
  });

  it("idempotency keys replay the original response and reject body reuse", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const item = await createMenuItem(owner, { name: "Idli", pricePaise: 5000 });
    const headers = { "idempotency-key": "idem-test-1" };
    const first = await owner.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }] }, headers);
    expect(first.status).toBe(200);
    const second = await owner.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }] }, headers);
    expect(second.status).toBe(200);
    expect(second.data.id).toBe(first.data.id);
    expect(second.res.headers.get("x-idempotent-replay")).toBe("true");
    const mismatch = await owner.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: item.id, qty: 2 }] }, headers);
    expect(mismatch.status).toBe(409);
    expect(mismatch.error?.code).toBe("idempotency_key_reused");
  });

  it("item prices are server-derived while custom lines need allowCustomLines and manager approval", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const item = await createMenuItem(owner, { name: "Dosa", pricePaise: 20000 });
    const tampered = await owner.wait("POST", "/orders", {
      channel: "takeaway",
      lines: [{ itemId: item.id, qty: 1, pricePaise: 1, taxRateBps: 0 }],
    });
    expect(tampered.status).toBe(200);
    expect(tampered.data.total_paise).toBeGreaterThan(19000);

    const noFlag = await owner.wait("POST", "/orders", {
      channel: "takeaway",
      lines: [{ name: "Special", pricePaise: 10000, qty: 1 }],
    });
    expect(noFlag.status).toBe(400);

    const cashier = await addStaff(db, owner, { name: "Cashier", role: "cashier" });
    const cashierCustom = await asStaff(db, cashier.token).wait("POST", "/orders", {
      channel: "takeaway",
      allowCustomLines: true,
      lines: [{ name: "Special", pricePaise: 10000, qty: 1, taxRateBps: 500 }],
    });
    expect(cashierCustom.status).toBe(403);
    expect(cashierCustom.error?.code).toBe("manager_pin_required");

    const ownerCustom = await owner.wait("POST", "/orders", {
      channel: "takeaway",
      allowCustomLines: true,
      lines: [{ name: "Special", pricePaise: 10000, qty: 1, taxRateBps: 500 }],
    });
    expect(ownerCustom.status).toBe(200);
    const audit = db
      .prepare(`SELECT 1 FROM audit_log WHERE restaurant_id = ? AND action = 'order.custom_lines' AND entity_id = ?`)
      .get(owner.restaurantId, ownerCustom.data.id);
    expect(audit).toBeTruthy();
  });

  it("alerts when stock crosses the low-stock threshold and keeps negative balances visible", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const ing = await owner.wait("POST", "/ingredients", { name: "Rice", unit: "kg", stockQty: 10, lowStockThreshold: 5 });
    expect(ing.status).toBe(200);
    const id = ing.data.id;
    expect((await owner.wait("POST", `/ingredients/${id}/adjust`, { delta: -6 })).status).toBe(200);
    const low = db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE restaurant_id = ? AND type = 'low_stock'`).get(owner.restaurantId) as {
      n: number;
    };
    expect(low.n).toBe(1);
    expect((await owner.wait("POST", `/ingredients/${id}/adjust`, { delta: -6 })).status).toBe(200);
    const neg = db
      .prepare(`SELECT COUNT(*) AS n FROM notifications WHERE restaurant_id = ? AND type = 'negative_stock'`)
      .get(owner.restaurantId) as { n: number };
    expect(neg.n).toBe(1);
    const aud = db
      .prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE restaurant_id = ? AND action = 'inventory.adjusted'`)
      .get(owner.restaurantId) as { n: number };
    expect(aud.n).toBe(2);
  });

  it("restricts outletId=all views to owners and managers", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const cashier = await addStaff(db, owner, { name: "Cashier", role: "cashier" });
    expect((await owner.wait("GET", "/orders?outletId=all")).status).toBe(200);
    const denied = await asStaff(db, cashier.token).wait("GET", "/orders?outletId=all");
    expect(denied.status).toBe(403);
  });
});
