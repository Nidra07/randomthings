import { describe, it, expect } from "vitest";
import { freshDb, signup, createMenuItem, addStaff, asStaff } from "./helpers";

async function seededOrder() {
  const db = freshDb();
  const acc = await signup(db);
  const cat = await acc.wait("POST", "/menu/categories", { name: "Mains", sortOrder: 1 });
  expect(cat.status).toBe(200);
  const station = await acc.wait("POST", "/stations", { name: "Hot Kitchen", kind: "kitchen", categoryIds: [cat.data.id] });
  expect(station.status).toBe(200);
  const ingredient = await acc.wait("POST", "/ingredients", {
    name: "Paneer",
    unit: "g",
    stockQty: 1000,
    lowStockThreshold: 100,
    costPaisePerUnit: 1,
  });
  expect(ingredient.status).toBe(200);
  const item = await createMenuItem(acc, { name: "Paneer Tikka", pricePaise: 32000, taxRateBps: 500, categoryId: cat.data.id });
  const recipe = await acc.wait("PUT", `/recipes/${item.id}`, { ingredients: [{ ingredientId: ingredient.data.id, qty: 200, unit: "g" }] });
  expect(recipe.status).toBe(200);
  return { db, acc, cat, station, ingredient, item };
}

describe("Phase 2 service floor operations", () => {
  it("menu edits, sold-out toggles and new categories reach GET /menu", async () => {
    const { acc, item } = await seededOrder();
    const cat2 = await acc.wait("POST", "/menu/categories", { name: "Specials", sortOrder: 2 });
    expect(cat2.status).toBe(200);

    const patched = await acc.wait("PATCH", `/menu/items/${item.id}`, { pricePaise: 35000, categoryId: cat2.data.id });
    expect(patched.status).toBe(200);

    const soldOut = await acc.wait("PATCH", `/menu/items/${item.id}`, { available: false });
    expect(soldOut.status).toBe(200);

    const menu = await acc.wait("GET", "/menu");
    expect(menu.status).toBe(200);
    const row = menu.data.items.find((i: any) => i.id === item.id);
    expect(row.effective_price_paise).toBe(35000);
    expect(row.effective_available).toBe(0);
    expect(row.category_name).toBe("Specials");
    expect(menu.data.categories.map((c: any) => c.name)).toContain("Specials");
  });

  it("order fired shows on KDS, advances to ready, bills, takes payment and deducts stock", async () => {
    const { db, acc, ingredient, item } = await seededOrder();
    const fired = await acc.wait("POST", "/orders", { channel: "dine_in", lines: [{ itemId: item.id, qty: 2 }] });
    expect(fired.status).toBe(200);
    const orderId = fired.data.id;

    const stockAfterFire = await acc.wait("GET", "/ingredients");
    expect(stockAfterFire.data.find((i: any) => i.id === ingredient.data.id).stock_qty).toBe(600);

    const kots = await acc.wait("GET", "/kots");
    expect(kots.status).toBe(200);
    const kot = kots.data.kots.find((k: any) => k.order_id === orderId);
    expect(kot).toBeTruthy();
    expect(kot.status).toBe("queued");
    expect(kot.lines.length).toBe(1);

    const started = await acc.wait("PATCH", `/kots/${kot.id}`, { status: "preparing" });
    expect(started.status).toBe(200);
    const ready = await acc.wait("PATCH", `/kots/${kot.id}`, { status: "ready" });
    expect(ready.status).toBe(200);
    const afterReady = await acc.wait("GET", `/orders/${orderId}`);
    expect(afterReady.data.status).toBe("ready");

    const billRes = await acc.wait("POST", "/bills", { orderId, idempotencyKey: `bill-${orderId}` });
    expect(billRes.status).toBe(200);
    const bill = billRes.data;
    expect(bill.total_paise).toBeGreaterThan(0);
    expect(bill.paid_paise).toBe(0);

    const half = Math.floor(bill.total_paise / 2);
    const first = await acc.wait("POST", `/bills/${bill.id}/payments`, { method: "cash", amountPaise: half });
    expect(first.status).toBe(200);
    expect(first.data.paid_paise).toBe(half);
    expect(first.data.status).not.toBe("paid");

    const rest = bill.total_paise - half;
    const second = await acc.wait("POST", `/bills/${bill.id}/payments`, { method: "upi", amountPaise: rest, gatewayRef: "UPI-TEST-1" });
    expect(second.status).toBe(200);
    expect(second.data.paid_paise).toBe(bill.total_paise);
    expect(second.data.status).toBe("paid");

    const adjusted = await acc.wait("POST", `/ingredients/${ingredient.data.id}/adjust`, { delta: 400, note: "Morning delivery" });
    expect(adjusted.status).toBe(200);
    expect(adjusted.data.balanceAfter).toBe(1000);

    const low = await acc.wait("POST", "/orders", { channel: "dine_in", lines: [{ itemId: item.id, qty: 3 }] });
    expect(low.status).toBe(200);
    const stockNow = await acc.wait("GET", "/ingredients");
    const paneer = stockNow.data.find((i: any) => i.id === ingredient.data.id);
    expect(paneer.stock_qty).toBe(400);
    expect(Boolean(paneer.low_stock)).toBe(false);

    const exhausted = await acc.wait("POST", "/orders", { channel: "dine_in", lines: [{ itemId: item.id, qty: 2 }] });
    expect(exhausted.status).toBe(200);
    const stockFinal = await acc.wait("GET", "/ingredients");
    const paneerFinal = stockFinal.data.find((i: any) => i.id === ingredient.data.id);
    expect(paneerFinal.stock_qty).toBe(0);
    expect(Boolean(paneerFinal.low_stock)).toBe(true);
    void db;
  });

  it("splits a bill into two payable parts and rejects splits missing lines", async () => {
    const { acc } = await seededOrder();
    const itemA = await createMenuItem(acc, { name: "Garlic Naan", pricePaise: 7500, taxRateBps: 500 });
    const itemB = await createMenuItem(acc, { name: "Sweet Lassi", pricePaise: 9000, taxRateBps: 500 });
    const order = await acc.wait("POST", "/orders", { channel: "dine_in", lines: [{ itemId: itemA.id, qty: 2 }, { itemId: itemB.id, qty: 1 }] });
    expect(order.status).toBe(200);
    const billRes = await acc.wait("POST", "/bills", { orderId: order.data.id });
    expect(billRes.status).toBe(200);
    const detail = await acc.wait("GET", `/bills/${billRes.data.id}`);
    expect(detail.data.lines.length).toBe(2);
    const [firstLine, secondLine] = detail.data.lines;

    const bad = await acc.wait("POST", `/bills/${billRes.data.id}/split`, {
      splits: [{ lineIds: [{ lineId: firstLine.id, qty: firstLine.qty }, { lineId: secondLine.id, qty: secondLine.qty }] }, { lineIds: [] }],
    });
    expect(bad.status).toBe(400);

    const split = await acc.wait("POST", `/bills/${billRes.data.id}/split`, {
      splits: [
        { lineIds: [{ lineId: firstLine.id, qty: firstLine.qty }] },
        { lineIds: [{ lineId: secondLine.id, qty: secondLine.qty }], customerName: "Second guest" },
      ],
    });
    expect(split.status).toBe(200);
    expect(split.data.bills.length).toBe(2);
    const totals = split.data.bills.map((b: any) => b.total_paise);
    expect(totals[0] + totals[1]).toBe(billRes.data.total_paise);
    expect(split.data.bills[1].customer_name).toBe("Second guest");

    const paySplit = await acc.wait("POST", `/bills/${split.data.bills[1].id}/payments`, {
      method: "cash",
      amountPaise: split.data.bills[1].total_paise,
    });
    expect(paySplit.status).toBe(200);
    expect(paySplit.data.status).toBe("paid");
  });

  it("refuses menu and stock writes for a kitchen-only role", async () => {
    const { db, acc, item } = await seededOrder();
    const kitchen = asStaff(db, (await addStaff(db, acc, { name: "Chef", role: "kitchen" })).token);
    const patch = await kitchen.wait("PATCH", `/menu/items/${item.id}`, { pricePaise: 1000 });
    expect(patch.status).toBe(403);
    const adjust = await kitchen.wait("POST", "/ingredients/not-a-real-id/adjust", { delta: 10 });
    expect(adjust.status).toBe(403);
  });
});
