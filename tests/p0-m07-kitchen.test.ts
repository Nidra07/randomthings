import { describe, it, expect } from "vitest";
import { freshDb, signup, createMenuItem, addStaff, asStaff } from "./helpers";

describe("P0 M07 stations, printers and KDS routing", () => {
  it("routes category items to a station and assigns the station printer to KOT print jobs", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const cat = await acc.wait("POST", "/menu/categories", { name: "Mocktails", sortOrder: 1 });
    expect(cat.status).toBe(200);
    const station = await acc.wait("POST", "/stations", {
      name: "Bar",
      kind: "bar",
      categoryIds: [cat.data.id],
    });
    expect(station.status).toBe(200);
    expect(station.data.category_ids).toEqual([cat.data.id]);

    const printer = await acc.wait("POST", "/printers", {
      name: "Bar Printer",
      type: "network",
      paperWidthMm: 80,
      stationId: station.data.id,
      address: "192.168.1.40:9100",
    });
    expect(printer.status).toBe(200);
    expect(printer.data.station_id).toBe(station.data.id);

    const item = await createMenuItem(acc, { name: "Virgin Mojito", pricePaise: 18000, categoryId: cat.data.id });
    const order = await acc.wait("POST", "/orders", { channel: "dine_in", lines: [{ itemId: item.id, qty: 2 }] });
    expect(order.status).toBe(200);

    const kots = db.prepare(`SELECT station_id FROM kots WHERE order_id = ?`).all(order.data.id) as { station_id: string }[];
    expect(kots.length).toBe(1);
    expect(kots[0].station_id).toBe(station.data.id);
    const jobs = db
      .prepare(`SELECT printer_name, printer_id, payload FROM print_jobs WHERE restaurant_id = ? AND kot_id IN (SELECT id FROM kots WHERE order_id = ?)`)
      .all(acc.restaurantId, order.data.id) as { printer_name: string; printer_id: string; payload: string }[];
    expect(jobs.length).toBe(1);
    expect(jobs[0].printer_name).toBe("Bar Printer");
    expect(jobs[0].printer_id).toBe(printer.data.id);
    expect(JSON.parse(jobs[0].payload).printerName).toBe("Bar Printer");
  });

  it("validates station/printer input and rejects unauthorized roles", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const cashier = asStaff(db, (await addStaff(db, acc, { name: "Cashier", role: "cashier" })).token);
    const denied = await cashier.wait("POST", "/stations", { name: "Grill", kind: "grill" });
    expect(denied.status).toBe(403);

    const badStation = await acc.wait("POST", "/stations", { name: "", kind: "bar" });
    expect(badStation.status).toBe(400);
    expect(badStation.error.code).toBe("validation_error");

    const station = await acc.wait("POST", "/stations", { name: "Dessert", kind: "dessert" });
    expect(station.status).toBe(200);
    const badPrinter = await acc.wait("POST", "/printers", {
      name: "Dessert Printer",
      type: "wifi",
      paperWidthMm: 100,
      stationId: station.data.id,
    });
    expect(badPrinter.status).toBe(400);
    const missingStation = await acc.wait("POST", "/printers", {
      name: "Dessert Printer",
      type: "usb",
      paperWidthMm: 58,
      stationId: "does-not-exist",
    });
    expect(missingStation.status).toBe(404);
  });
});
