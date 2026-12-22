import { describe, it, expect } from "vitest";
import { freshDb, signup } from "./helpers";

async function platformAdmin() {
  const db = freshDb();
  const owner = await signup(db, { restaurantName: "Spice Route" });
  db.prepare(`UPDATE users SET is_platform_admin = 1 WHERE id = ?`).run(owner.userId);
  const tenant = await signup(db, { restaurantName: "Other Kitchen" });
  return { db, admin: owner, tenant };
}

describe("Phase 3 SaaS control plane", () => {
  it("returns tenant detail with outlets, staff, stats and invoices, and blocks non-admins", async () => {
    const { admin, tenant } = await platformAdmin();
    const detail = await admin.wait("GET", `/platform/restaurants/${tenant.restaurantId}`);
    expect(detail.status).toBe(200);
    expect(detail.data.restaurant.name).toBe("Other Kitchen");
    expect(detail.data.outlets.length).toBeGreaterThanOrEqual(1);
    expect(detail.data.staff.length).toBeGreaterThanOrEqual(1);
    expect(detail.data.stats.orders).toBe(0);
    expect(Array.isArray(detail.data.invoices)).toBe(true);
    expect((await tenant.wait("GET", `/platform/restaurants/${tenant.restaurantId}`)).status).toBe(403);
    expect((await admin.wait("GET", "/platform/restaurants/missing")).status).toBe(404);
  });

  it("changes status with reason, writes audit and shows it on the filtered activity timeline", async () => {
    const { db, admin, tenant } = await platformAdmin();
    const patched = await admin.wait("PATCH", `/platform/restaurants/${tenant.restaurantId}`, {
      status: "suspended",
      reason: "Payment overdue",
    });
    expect(patched.status).toBe(200);
    expect(patched.data.status).toBe("suspended");

    const row = db
      .prepare(`SELECT action, reason FROM audit_log WHERE restaurant_id = ? AND action = 'platform.restaurant_status'`)
      .get(tenant.restaurantId) as { action: string; reason: string } | undefined;
    expect(row?.reason).toBe("Payment overdue");

    const feed = await admin.wait("GET", `/platform/activity?restaurantId=${tenant.restaurantId}&action=platform`);
    expect(feed.status).toBe(200);
    expect(feed.data.length).toBeGreaterThanOrEqual(1);
    expect(feed.data.every((r: any) => r.restaurant_id === tenant.restaurantId)).toBe(true);
    expect(feed.data[0].restaurant_name).toBe("Other Kitchen");
  });

  it("renews a subscription with an invoice and edits trial/period fields with audit", async () => {
    const { db, admin, tenant } = await platformAdmin();
    const renewed = await admin.wait("POST", `/platform/restaurants/${tenant.restaurantId}/subscription/invoice`, {
      planCode: "growth",
      months: 2,
    });
    expect(renewed.status).toBe(200);
    expect(renewed.data.invoice.status).toBe("paid");
    expect(renewed.data.subscription.status).toBe("active");
    expect(renewed.data.subscription.plan_code).toBe("growth");

    const edited = await admin.wait("PATCH", `/platform/restaurants/${tenant.restaurantId}/subscription`, {
      status: "trial",
      planCode: "pro",
      trialEndsAt: "2026-12-31T00:00:00.000Z",
    });
    expect(edited.status).toBe(200);
    expect(edited.data.plan_code).toBe("pro");
    expect(edited.data.trial_ends_at).toBe("2026-12-31T00:00:00.000Z");

    const audits = db
      .prepare(`SELECT action FROM audit_log WHERE restaurant_id = ? AND action IN ('platform.subscription_renewed','platform.subscription_updated')`)
      .all(tenant.restaurantId) as { action: string }[];
    expect(audits.map((a) => a.action).sort()).toEqual(["platform.subscription_renewed", "platform.subscription_updated"]);

    const bad = await admin.wait("POST", `/platform/restaurants/${tenant.restaurantId}/subscription/invoice`, {
      planCode: "growth",
      months: 0,
    });
    expect(bad.status).toBe(400);
  });

  it("edits a plan and the change reaches the public pricing endpoint and audit log", async () => {
    const { db, admin, tenant } = await platformAdmin();
    const before = await admin.wait("GET", "/platform/plans");
    expect(before.status).toBe(200);
    const growth = before.data.find((p: any) => p.code === "growth");
    expect(growth).toBeTruthy();

    const patched = await admin.wait("PATCH", "/platform/plans/growth", {
      name: "Growth Plus",
      pricePaise: 599900,
      features: ["Up to 4 outlets", "AI upsell suggestions"],
      active: true,
    });
    expect(patched.status).toBe(200);
    expect(patched.data.price_paise).toBe(599900);
    expect(JSON.parse(patched.data.features_json)).toEqual(["Up to 4 outlets", "AI upsell suggestions"]);

    const pub = await tenant.wait("GET", "/public/plans");
    expect(pub.status).toBe(200);
    const listed = pub.data.plans.find((p: any) => p.code === "growth");
    expect(listed.pricePaise).toBe(599900);
    expect(listed.name).toBe("Growth Plus");

    const audit = db
      .prepare(`SELECT before_json, after_json FROM audit_log WHERE action = 'platform.plan_updated' AND entity_id = 'growth'`)
      .get() as { before_json: string; after_json: string } | undefined;
    expect(audit).toBeTruthy();
    expect(JSON.parse(audit!.before_json).pricePaise).toBe(growth.price_paise);
    expect(JSON.parse(audit!.after_json).pricePaise).toBe(599900);

    const invalid = await admin.wait("PATCH", "/platform/plans/growth", { pricePaise: -10 });
    expect(invalid.status).toBe(400);

    const hidden = await admin.wait("PATCH", "/platform/plans/starter", { active: false });
    expect(hidden.status).toBe(200);
    const pub2 = await tenant.wait("GET", "/public/plans");
    expect(pub2.data.plans.some((p: any) => p.code === "starter")).toBe(false);
  });

  it("manages announcements, feature flags and expenses end to end", async () => {
    const { admin, tenant } = await platformAdmin();

    const created = await admin.wait("POST", "/platform/announcements", {
      title: "Diwali hours",
      body: "Support is available 8am to 10pm.",
    });
    expect(created.status).toBe(200);
    const list = await admin.wait("GET", "/platform/announcements");
    expect(list.data.some((a: any) => a.title === "Diwali hours")).toBe(true);
    const removed = await admin.wait("DELETE", `/platform/announcements/${created.data.id}`);
    expect(removed.status).toBe(200);
    const after = await admin.wait("GET", "/platform/announcements");
    expect(after.data.some((a: any) => a.id === created.data.id)).toBe(false);
    expect((await tenant.wait("GET", "/platform/announcements")).status).toBe(403);

    const flag = await admin.wait("PUT", "/platform/feature-flags/ai_upsell_v2", {
      description: "New upsell model",
      enabled: true,
      rolloutPercent: 25,
    });
    expect(flag.status).toBe(200);
    const flagOff = await admin.wait("PUT", "/platform/feature-flags/ai_upsell_v2", {
      description: "New upsell model",
      enabled: false,
      rolloutPercent: 25,
    });
    expect(flagOff.status).toBe(200);
    const flags = await admin.wait("GET", "/platform/feature-flags");
    const stored = flags.data.find((f: any) => f.key === "ai_upsell_v2");
    expect(stored.enabled).toBe(0);

    const exp = await admin.wait("POST", "/platform/expenses", {
      category: "Hosting",
      description: "Render invoice",
      amountPaise: 125000,
      spentAt: "2026-12-01",
      restaurantId: tenant.restaurantId,
    });
    expect(exp.status).toBe(200);
    const inRange = await admin.wait("GET", "/platform/expenses?from=2026-12-01&to=2026-12-31T23:59:59.999Z");
    expect(inRange.data.some((e: any) => e.id === exp.data.id)).toBe(true);
    const outOfRange = await admin.wait("GET", "/platform/expenses?from=2026-11-01&to=2026-11-30T23:59:59.999Z");
    expect(outOfRange.data.some((e: any) => e.id === exp.data.id)).toBe(false);
    const deleted = await admin.wait("DELETE", `/platform/expenses/${exp.data.id}`);
    expect(deleted.status).toBe(200);
    expect((await admin.wait("DELETE", `/platform/expenses/${exp.data.id}`)).status).toBe(404);
  });
});
