import crypto from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { freshDb, api } from "./helpers";
import { seedDatabase } from "@/scripts/seed";
import { DEMO_ACCOUNTS, DEMO_PLATFORM_ACCOUNT } from "@/lib/demo-accounts";

let demoPassword = "";

beforeAll(() => {
  demoPassword = `Demo-${crypto.randomBytes(8).toString("hex")}`;
  process.env.DEMO_PASSWORD = demoPassword;
});

afterAll(() => {
  delete process.env.DEMO_PASSWORD;
});

describe("seed script", () => {
  it("creates platform admin, demo restaurants, tables, menu, orders, KOTs, bills, stock and CRM rows", () => {
    const db = freshDb();
    const summary = seedDatabase(db, { demoPassword });
    expect(summary.restaurants).toBe(2);
    expect(summary.users).toBe(5);
    expect(summary.tables).toBe(10);
    expect(summary.menuItems).toBe(23);
    const categories = db.prepare(`SELECT COUNT(*) AS c FROM categories`).get() as { c: number };
    expect(categories.c).toBe(8);
    const uncategorised = db
      .prepare(`SELECT COUNT(*) AS c FROM menu_items mi LEFT JOIN categories c ON c.id = mi.category_id WHERE c.id IS NULL`)
      .get() as { c: number };
    expect(uncategorised.c).toBe(0);
    expect(summary.orders).toBe(6);
    expect(summary.kots).toBeGreaterThan(0);
    expect(summary.bills).toBe(3);
    expect(summary.ingredients).toBe(12);
    expect(summary.customers).toBe(7);

    const admin = db.prepare(`SELECT is_platform_admin FROM users WHERE email = ?`).get(DEMO_PLATFORM_ACCOUNT.identifier) as { is_platform_admin: number };
    expect(admin.is_platform_admin).toBe(1);
    const lowStock = db.prepare(`SELECT COUNT(*) AS c FROM ingredients WHERE stock_qty <= low_stock_threshold AND restaurant_id = 'seed-rest-spice-route-kitchen'`).get() as { c: number };
    expect(lowStock.c).toBeGreaterThan(0);
    db.close();
  });

  it("is idempotent when run twice on the same database", () => {
    const db = freshDb();
    const first = seedDatabase(db, { demoPassword });
    const second = seedDatabase(db, { demoPassword });
    expect(second).toEqual(first);
    db.close();
  });

  it("requires a demo password from the environment or options", () => {
    const saved = process.env.DEMO_PASSWORD;
    delete process.env.DEMO_PASSWORD;
    try {
      const db = freshDb();
      expect(() => seedDatabase(db)).toThrow(/DEMO_PASSWORD/);
      db.close();
    } finally {
      process.env.DEMO_PASSWORD = saved;
    }
  });
});

describe("public plans and demo accounts", () => {
  it("serves active plans without auth and seeds them on an empty database", async () => {
    const db = freshDb();
    const res = await api(db, "GET", "/public/plans");
    expect(res.status).toBe(200);
    expect(res.data.currency).toBe("INR");
    expect(res.data.plans.map((p: { code: string }) => p.code)).toEqual(["starter", "growth", "pro"]);
    expect(res.data.plans.map((p: { pricePaise: number }) => p.pricePaise)).toEqual([39900, 79900, 129900]);
    for (const plan of res.data.plans) expect(plan.features.length).toBeGreaterThan(0);
    db.close();
  });

  it("exposes demo-fill accounts only when DEMO_PASSWORD is configured", async () => {
    const db = freshDb();
    const enabled = await api(db, "GET", "/public/demo-accounts?surface=app");
    expect(enabled.status).toBe(200);
    expect(enabled.data.enabled).toBe(true);
    expect(enabled.data.accounts.length).toBe(DEMO_ACCOUNTS.filter((a) => a.surface === "app").length);
    expect(enabled.data.accounts[0].password).toBe(demoPassword);

    const platform = await api(db, "GET", "/public/demo-accounts?surface=platform");
    expect(platform.data.accounts.map((a: { identifier: string }) => a.identifier)).toEqual([DEMO_PLATFORM_ACCOUNT.identifier]);

    const saved = process.env.DEMO_PASSWORD;
    delete process.env.DEMO_PASSWORD;
    try {
      const disabled = await api(db, "GET", "/public/demo-accounts?surface=app");
      expect(disabled.data.enabled).toBe(false);
      expect(disabled.data.accounts).toEqual([]);
    } finally {
      process.env.DEMO_PASSWORD = saved;
    }
    db.close();
  });
});

describe("seeded demo flows", () => {
  it("lets the demo owner log in, read the dashboard and fire an idempotent order", async () => {
    const db = freshDb();
    seedDatabase(db, { demoPassword });

    const ownerLogin = await api(db, "POST", "/auth/login", { body: { identifier: "owner@spiceroute.test", password: demoPassword } });
    expect(ownerLogin.status).toBe(200);
    const token = ownerLogin.data.token as string;

    const me = await api(db, "GET", "/auth/me", { token });
    expect(me.status).toBe(200);
    expect(me.data.memberships[0].role).toBe("owner");
    expect(me.data.restaurant.name).toBe("Spice Route Kitchen");

    const dashboard = await api(db, "GET", "/reports/dashboard", { token });
    expect(dashboard.status).toBe(200);
    expect(dashboard.data.sales_paise).toBeGreaterThan(0);
    expect(dashboard.data.top_items.length).toBeGreaterThan(0);
    expect(dashboard.data.tables_occupied).toBeGreaterThan(0);

    const floor = await api(db, "GET", "/tables", { token });
    expect(floor.status).toBe(200);
    expect(floor.data.tables.length).toBe(6);
    const free = floor.data.tables.find((t: { session: unknown }) => !t.session);
    expect(free).toBeTruthy();

    const menu = await api(db, "GET", "/menu", { token });
    const item = menu.data.items[0];
    const idempotencyKey = `test-${crypto.randomUUID()}`;
    const body = { channel: "dine_in", source: "pos", tableId: free.id, lines: [{ itemId: item.id, qty: 1 }], idempotencyKey };
    const first = await api(db, "POST", "/orders", { token, body });
    expect([200, 201]).toContain(first.status);
    const second = await api(db, "POST", "/orders", { token, body });
    expect(second.data.id).toBe(first.data.id);

    const after = await api(db, "GET", "/tables", { token });
    const opened = after.data.tables.find((t: { id: string }) => t.id === free.id);
    expect(opened.session).toBeTruthy();
    db.close();
  });

  it("keeps tenants isolated and restricts platform overview to platform admins", async () => {
    const db = freshDb();
    seedDatabase(db, { demoPassword });

    const owner = await api(db, "POST", "/auth/login", { body: { identifier: "owner@spiceroute.test", password: demoPassword } });
    const other = await api(db, "POST", "/auth/login", { body: { identifier: "owner@coastalcatch.test", password: demoPassword } });
    const spiceOrders = await api(db, "GET", "/orders", { token: owner.data.token });
    const coastalOrders = await api(db, "GET", "/orders", { token: other.data.token });
    expect(spiceOrders.data.orders.length).toBeGreaterThan(0);
    expect(coastalOrders.data.orders.length).toBeGreaterThan(0);
    const spiceIds = new Set(spiceOrders.data.orders.map((o: { id: string }) => o.id));
    for (const order of coastalOrders.data.orders) expect(spiceIds.has(order.id)).toBe(false);

    const crossTenant = await api(db, "GET", `/orders/${spiceOrders.data.orders[0].id}`, { token: other.data.token });
    expect(crossTenant.status).toBe(404);

    const forbidden = await api(db, "GET", "/platform/overview", { token: owner.data.token });
    expect(forbidden.status).toBe(403);

    const adminLogin = await api(db, "POST", "/auth/login", { body: { identifier: DEMO_PLATFORM_ACCOUNT.identifier, password: demoPassword } });
    expect(adminLogin.status).toBe(200);
    const overview = await api(db, "GET", "/platform/overview", { token: adminLogin.data.token });
    expect(overview.status).toBe(200);
    expect(overview.data.totals.restaurants).toBe(2);
    expect(overview.data.totals.mrr_paise).toBe(79900);
    expect(overview.data.totals.gmv_paise).toBeGreaterThan(0);
    const planCodes = overview.data.restaurants.map((r: { plan_code: string }) => r.plan_code).sort();
    expect(planCodes).toEqual(["growth", "starter"]);
    db.close();
  });
});
