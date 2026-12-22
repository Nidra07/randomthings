import { describe, it, expect } from "vitest";
import { freshDb, signup, api } from "./helpers";
import { totpCode } from "@/lib/totp";

describe("Audit fixes", () => {
  it("rate limits anonymous public feedback writes per client", async () => {
    const db = freshDb();
    const owner = await signup(db);
    for (let i = 0; i < 20; i++) {
      const res = await api(db, "POST", "/public/feedback", { body: { slug: owner.slug, rating: 5, comment: "ok" } });
      expect(res.status).toBe(200);
    }
    const blocked = await api(db, "POST", "/public/feedback", { body: { slug: owner.slug, rating: 5, comment: "spam" } });
    expect(blocked.status).toBe(409);
  });

  it("stores TOTP secrets encrypted at rest and still verifies codes", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const setup = await owner.wait("POST", "/auth/2fa/setup", {});
    expect(setup.status).toBe(200);
    const stored = db.prepare(`SELECT two_factor_secret FROM users WHERE id = ?`).get(owner.userId) as { two_factor_secret: string };
    expect(stored.two_factor_secret.startsWith("enc:v1:")).toBe(true);
    expect(stored.two_factor_secret).not.toContain(setup.data.secret);

    const enabled = await owner.wait("POST", "/auth/2fa/enable", { code: totpCode(setup.data.secret) });
    expect(enabled.status).toBe(200);
    const email = (db.prepare(`SELECT email FROM users WHERE id = ?`).get(owner.userId) as { email: string }).email;
    const login = await api(db, "POST", "/auth/login", {
      body: { identifier: email, password: "password123", restaurantId: owner.restaurantId, totpCode: totpCode(setup.data.secret) },
    });
    expect(login.status).toBe(200);
  });
});
