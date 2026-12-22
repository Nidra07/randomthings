import { describe, it, expect } from "vitest";
import { freshDb, signup } from "./helpers";

describe("Phase 4 team, guests and settings", () => {
  it("lists and configures stations and printers for the active outlet", async () => {
    const db = freshDb();
    const owner = await signup(db, { restaurantName: "Spice Route" });

    const stationsBefore = await owner.wait("GET", "/stations");
    expect(stationsBefore.status).toBe(200);
    expect(stationsBefore.data.length).toBeGreaterThanOrEqual(1);
    expect(stationsBefore.data[0]).toHaveProperty("categories");

    const created = await owner.wait("POST", "/stations", { name: "Tandoor", kind: "grill" });
    expect(created.status).toBe(200);
    expect(created.data.kind).toBe("grill");

    const stations = await owner.wait("GET", "/stations");
    expect(stations.data.some((s: any) => s.id === created.data.id)).toBe(true);

    const printer = await owner.wait("POST", "/printers", {
      name: "Kitchen KOT",
      type: "network",
      paperWidthMm: 80,
      stationId: created.data.id,
      address: "192.168.1.50:9100",
    });
    expect(printer.status).toBe(200);

    const printers = await owner.wait("GET", "/printers");
    expect(printers.status).toBe(200);
    const row = printers.data.find((p: any) => p.id === printer.data.id);
    expect(row.station_name).toBe("Tandoor");

    const paused = await owner.wait("PATCH", `/printers/${printer.data.id}`, { active: false });
    expect(paused.status).toBe(200);
    expect(paused.data.active).toBe(0);

    const audit = db.prepare(`SELECT action FROM audit_log WHERE entity_id = ? AND action = 'printer.updated'`).get(printer.data.id);
    expect(audit).toBeTruthy();

    const missing = await owner.wait("PATCH", "/printers/nope", { active: true });
    expect(missing.status).toBe(404);
  });

  it("reads and updates outlet profile and tax settings with validation", async () => {
    const db = freshDb();
    const owner = await signup(db, { restaurantName: "Spice Route" });

    const settings = await owner.wait("GET", "/settings");
    expect(settings.status).toBe(200);
    expect(settings.data.outlets.length).toBeGreaterThanOrEqual(1);
    expect(settings.data.settings).toHaveProperty("tax.default_rate_bps");

    const patched = await owner.wait("PATCH", "/settings", {
      restaurant: { gstin: "27ABCDE1234F1Z5", fssai: "12345678901234" },
      outlet: { name: "Spice Route — Main", city: "Pune", stateCode: "27", pincode: "411001", phone: "9876543210" },
      settings: { "tax.scheme": "regular", "tax.default_rate_bps": 500, "tax.prices_include_tax": true, "orders.max_discount_percent": 25 },
    });
    expect(patched.status).toBe(200);

    const after = await owner.wait("GET", "/settings");
    expect(after.data.outlet.name).toBe("Spice Route — Main");
    expect(after.data.settings["orders.max_discount_percent"]).toBe("25");
    expect(after.data.restaurant.gstin).toBe("27ABCDE1234F1Z5");

    const invalid = await owner.wait("PATCH", "/settings", { settings: { "tax.default_rate_bps": 5000 } });
    expect(invalid.status).toBe(400);
  });
});
