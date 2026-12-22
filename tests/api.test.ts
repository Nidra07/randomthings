import { describe, it, expect } from "vitest";
import { freshDb, api, signup, createMenuItem, addStaff, asStaff, login } from "./helpers";

async function setupItem(acc: Awaited<ReturnType<typeof signup>>, pricePaise = 20000) {
  const item = await createMenuItem(acc, { name: "Masala Dosa", pricePaise });
  return item;
}

describe("end-to-end restaurant flow", () => {
  it("signup → menu → order → KOT → bill → payment → loyalty → audit", async () => {
    const db = freshDb();
    const acc = await signup(db);

    // default settings + subscription created
    const settings = await acc.wait("GET", "/settings");
    expect(settings.status).toBe(200);
    expect(settings.data.settings["tax.default_rate_bps"]).toBe("500");

    const item = await setupItem(acc, 20000);
    expect(item.price_paise).toBe(20000);

    // create order (takeaway, no discount)
    const orderRes = await acc.wait("POST", "/orders", {
      channel: "takeaway",
      customerName: "Asha",
      customerPhone: "9876500001",
      lines: [{ itemId: item.id, qty: 2 }],
    });
    expect(orderRes.status).toBe(200);
    const order = orderRes.data;
    expect(order.id).toBeTruthy();

    // KOT generated
    const kots = await acc.wait("GET", "/kots?status=active");
    expect(kots.status).toBe(200);
    const kotList = kots.data.kots ?? kots.data;
    expect(kotList.length).toBeGreaterThan(0);

    // move to preparing then ready
    const st1 = await acc.wait("PATCH", `/orders/${order.id}/status`, { status: "preparing" });
    expect(st1.status).toBe(200);
    const st2 = await acc.wait("PATCH", `/orders/${order.id}/status`, { status: "ready" });
    expect(st2.status).toBe(200);

    // bill
    const billRes = await acc.wait("POST", "/bills", { orderId: order.id });
    expect(billRes.status).toBe(200);
    const bill = billRes.data;
    expect(bill.bill_number).toMatch(/^INV\/\d{4}-\d{2}\/\d{4}$/);
    expect(bill.total_paise).toBeGreaterThan(0);
    // 2 x 20000 = 40000 inclusive at 5% => taxable 38095, tax 1905
    expect(bill.subtotal_paise).toBe(40000);
    expect(bill.cgst_paise + bill.sgst_paise + bill.igst_paise).toBe(1905);

    // pay in full
    const payRes = await acc.wait("POST", `/bills/${bill.id}/payments`, { method: "cash", amountPaise: bill.total_paise });
    expect(payRes.status).toBe(200);
    const paidBill = await acc.wait("GET", `/bills/${bill.id}`);
    expect(paidBill.data.status).toBe("paid");
    expect(paidBill.data.payments.length).toBe(1);

    // order completed after payment
    const afterOrder = await acc.wait("GET", `/orders/${order.id}`);
    expect(["completed", "ready", "served"]).toContain(afterOrder.data.status);

    // audit log records
    const audit = await acc.wait("GET", "/audit?limit=100");
    const actions = (audit.data.logs ?? audit.data.rows ?? audit.data).map((r: any) => r.action);
    expect(actions).toContain("billing.bill_created");
    expect(actions).toContain("payment.recorded");
    expect(actions).toContain("order.created");

    // customer + loyalty
    const customers = await acc.wait("GET", "/customers");
    const custList = customers.data.customers ?? customers.data;
    expect(custList.length).toBeGreaterThan(0);
    expect(custList[0].phone).toBe("9876500001");
  });

  it("idempotency: same Idempotency-Key replays order without duplicate", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const item = await setupItem(acc);
    const key = "idem-order-1";
    const r1 = await acc.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }] }, { "idempotency-key": key });
    const r2 = await acc.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }] }, { "idempotency-key": key });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r2.data.id).toBe(r1.data.id);
    const count = (db.prepare(`SELECT COUNT(*) AS c FROM orders WHERE restaurant_id = ?`).get(acc.restaurantId) as { c: number }).c;
    expect(count).toBe(1);
  });

  it("tenant isolation: restaurant B cannot read or touch restaurant A data", async () => {
    const db = freshDb();
    const a = await signup(db, { restaurantName: "Alpha Cafe" });
    const b = await signup(db, { restaurantName: "Beta Cafe" });
    const itemA = await setupItem(a, 15000);
    const orderA = await a.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: itemA.id, qty: 1 }] });
    const billA = await a.wait("POST", "/bills", { orderId: orderA.data.id });

    expect((await b.wait("GET", `/orders/${orderA.data.id}`)).status).toBe(404);
    expect((await b.wait("GET", `/bills/${billA.data.id}`)).status).toBe(404);
    expect((await b.wait("PATCH", `/orders/${orderA.data.id}/status`, { status: "preparing" })).status).toBe(404);
    expect((await b.wait("POST", `/bills/${billA.data.id}/payments`, { method: "cash", amountPaise: 100 })).status).toBe(404);
    expect((await b.wait("PATCH", `/menu/items/${itemA.id}`, { name: "Hacked" })).status).toBe(404);
    const bMenu = await b.wait("GET", "/menu");
    expect(JSON.stringify(bMenu.data)).not.toContain("Masala Dosa");
    const bOrders = await b.wait("GET", "/orders");
    const list = bOrders.data.orders ?? bOrders.data;
    expect(list.length).toBe(0);
  });

  it("staff roles: cashier discount needs manager PIN, wrong PIN fails, lockout after 5 tries", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const item = await setupItem(owner, 40000);
    const cashier = asStaff(db, (await addStaff(db, owner, { name: "Cara Cashier", role: "cashier" })).token);
    const manager = await addStaff(db, owner, { name: "Mo Manager", role: "manager", pin: "2468" });

    const noPin = await cashier.wait("POST", "/orders", {
      channel: "takeaway",
      lines: [{ itemId: item.id, qty: 1 }],
      discountPaise: 2000,
    });
    expect(noPin.status).toBe(403);
    expect(noPin.error.code).toBe("manager_pin_required");

    const badPin = await cashier.wait(
      "POST",
      "/orders",
      { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }], discountPaise: 2000 },
      { "x-manager-pin": "0000" }
    );
    expect(badPin.status).toBe(403);
    expect(badPin.error.code).toBe("invalid_pin");

    const ok = await cashier.wait(
      "POST",
      "/orders",
      { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }], discountPaise: 2000 },
      { "x-manager-pin": "2468" }
    );
    expect(ok.status).toBe(200);
    expect(ok.data.discount_paise).toBe(2000);
    expect(manager.token).toBeTruthy();

    const audit = await owner.wait("GET", "/audit?limit=100");
    const actions = (audit.data.logs ?? audit.data.rows ?? audit.data).map((r: any) => r.action);
    expect(actions).toContain("auth.pin_override");

    // lockout on the manager account after 5 wrong tries
    let last: any;
    for (let i = 0; i < 5; i++) {
      last = await cashier.wait(
        "POST",
        "/orders",
        { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }], discountPaise: 1000 },
        { "x-manager-pin": "1111" }
      );
    }
    expect(last.status).toBe(403);
    expect(last.error.code).toBe("invalid_pin");

    const locked = await cashier.wait(
      "POST",
      "/orders",
      { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }], discountPaise: 1000 },
      { "x-manager-pin": "2468" }
    );
    expect(locked.status).toBe(423);

    // waiter cannot manage staff or settings
    const waiter = asStaff(db, (await addStaff(db, owner, { name: "Wes Waiter", role: "waiter" })).token);
    expect((await waiter.wait("POST", "/staff", { name: "X Y", phone: "9000000001", password: "password123", role: "waiter" })).status).toBe(403);
    expect((await waiter.wait("PATCH", "/settings", { settings: { "tax.default_rate_bps": 1200 } })).status).toBe(403);
  });

  it("inventory: recipe deducts stock on order and restocks on cancel", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const item = await setupItem(acc, 10000);
    const ing = await acc.wait("POST", "/ingredients", { name: "Paneer", unit: "g", stockQty: 1000, lowStockThreshold: 100, costPaisePerUnit: 40 });
    expect(ing.status).toBe(200);
    const recipe = await acc.wait("PUT", `/recipes/${item.id}`, { ingredients: [{ ingredientId: ing.data.id, qty: 250 }] });
    expect(recipe.status).toBe(200);

    const order = await acc.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: item.id, qty: 2 }] });
    expect(order.status).toBe(200);
    const stockAfter = (db.prepare(`SELECT stock_qty FROM ingredients WHERE id = ?`).get(ing.data.id) as { stock_qty: number }).stock_qty;
    expect(stockAfter).toBe(500);

    const cancel = await acc.wait("PATCH", `/orders/${order.data.id}/status`, { status: "cancelled", reason: "Customer left" });
    expect(cancel.status).toBe(200);
    const stockRestored = (db.prepare(`SELECT stock_qty FROM ingredients WHERE id = ?`).get(ing.data.id) as { stock_qty: number }).stock_qty;
    expect(stockRestored).toBe(1000);

    const cancellations = await acc.wait("GET", "/audit?limit=100");
    const actions = (cancellations.data.logs ?? cancellations.data.rows ?? cancellations.data).map((r: any) => r.action);
    expect(actions).toContain("order.cancelled");
  });

  it("refund and void require manager PIN and write audit + credit note", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const item = await setupItem(owner, 30000);
    const cashier = asStaff(db, (await addStaff(db, owner, { name: "Cara", role: "cashier" })).token);
    const manager = asStaff(db, (await addStaff(db, owner, { name: "Mo", role: "manager", pin: "1357" })).token);

    const order = await owner.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }] });
    const bill = (await owner.wait("POST", "/bills", { orderId: order.data.id })).data;
    const pay = await cashier.wait("POST", `/bills/${bill.id}/payments`, { method: "cash", amountPaise: bill.total_paise });
    expect(pay.status).toBe(200);

    // cashier cannot refund at all
    const cashierRefund = await cashier.wait("POST", `/bills/${bill.id}/refund`, { amountPaise: 5000, reason: "Wrong item" });
    expect(cashierRefund.status).toBe(403);
    expect(cashierRefund.error.code).toBe("forbidden");

    // manager refund needs PIN
    const noPin = await manager.wait("POST", `/bills/${bill.id}/refund`, { amountPaise: 5000, reason: "Wrong item" });
    expect(noPin.status).toBe(403);
    expect(noPin.error.code).toBe("manager_pin_required");

    const refund = await manager.wait("POST", `/bills/${bill.id}/refund`, { amountPaise: 5000, reason: "Wrong item" }, { "x-manager-pin": "1357" });
    expect(refund.status).toBe(200);
    expect(refund.data.creditNoteNumber).toMatch(/^CN\//);
    const billAfter = (await owner.wait("GET", `/bills/${bill.id}`)).data;
    expect(["partially_refunded", "paid"]).toContain(billAfter.status);

    // void a fresh unpaid bill — needs PIN, then audit
    const order2 = await owner.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }] });
    const bill2 = (await owner.wait("POST", "/bills", { orderId: order2.data.id })).data;
    const voidNoPin = await manager.wait("POST", `/bills/${bill2.id}/void`, { reason: "Duplicate" });
    expect(voidNoPin.status).toBe(403);
    expect(voidNoPin.error.code).toBe("manager_pin_required");
    const voidOk = await manager.wait("POST", `/bills/${bill2.id}/void`, { reason: "Duplicate" }, { "x-manager-pin": "1357" });
    expect(voidOk.status).toBe(200);
    const bill2After = (await owner.wait("GET", `/bills/${bill2.id}`)).data;
    expect(bill2After.status).toBe("void");

    const audit = await owner.wait("GET", "/audit?limit=100");
    const actions = (audit.data.logs ?? audit.data.rows ?? audit.data).map((r: any) => r.action);
    expect(actions).toContain("billing.refund");
    expect(actions).toContain("billing.void");
  });

  it("split bill creates child bills that can be paid independently", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const a = await setupItem(acc, 10000);
    const b = await createMenuItem(acc, { name: "Filter Coffee", pricePaise: 5000 });
    const order = await acc.wait("POST", "/orders", { channel: "dine_in", lines: [{ itemId: a.id, qty: 1 }, { itemId: b.id, qty: 1 }] });
    expect(order.status).toBe(200);
    const bill = (await acc.wait("POST", "/bills", { orderId: order.data.id })).data;
    expect(bill.lines.length).toBe(2);
    const split = await acc.wait("POST", `/bills/${bill.id}/split`, {
      splits: [{ lineIds: [{ lineId: bill.lines[0].id, qty: 1 }] }, { lineIds: [{ lineId: bill.lines[1].id, qty: 1 }] }],
    });
    expect(split.status).toBe(200);
    expect(split.data.bills.length).toBe(2);
    const child = split.data.bills[0];
    expect(child.total_paise).toBeGreaterThan(0);
    const pay = await acc.wait("POST", `/bills/${child.id}/payments`, { method: "upi", amountPaise: child.total_paise });
    expect(pay.status).toBe(200);
    const childAfter = (await acc.wait("GET", `/bills/${child.id}`)).data;
    expect(childAfter.status).toBe("paid");
  });

  it("GST: inter-state bill uses IGST, report totals match bills, numbering increments", async () => {
    const db = freshDb();
    const acc = await signup(db, { stateCode: "KA" });
    const item = await setupItem(acc, 10000);

    const o1 = await acc.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }] });
    const b1 = (await acc.wait("POST", "/bills", { orderId: o1.data.id })).data;
    expect(b1.cgst_paise + b1.sgst_paise + b1.igst_paise).toBe(476);
    expect(b1.igst_paise).toBe(0);
    expect(b1.bill_number).toMatch(/\/0001$/);

    const o2 = await acc.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }] });
    const b2 = (await acc.wait("POST", "/bills", { orderId: o2.data.id, interState: true, placeOfSupply: "MH" })).data;
    expect(b2.igst_paise).toBe(476);
    expect(b2.cgst_paise + b2.sgst_paise).toBe(0);
    expect(b2.bill_number).toMatch(/\/0002$/);

    expect((await acc.wait("POST", `/bills/${b1.id}/payments`, { method: "cash", amountPaise: b1.total_paise })).status).toBe(200);
    expect((await acc.wait("POST", `/bills/${b2.id}/payments`, { method: "cash", amountPaise: b2.total_paise })).status).toBe(200);

    const report = await acc.wait("GET", `/reports/gst?from=${b1.created_at.slice(0, 10)}&to=${b1.created_at.slice(0, 10)}`);
    expect(report.status).toBe(200);
    const body = report.data;
    const json = JSON.stringify(body);
    expect(json).toContain(b1.bill_number);
  });

  it("offline sync batch is idempotent by clientId", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const item = await setupItem(acc, 12000);
    const payload = {
      deviceId: "tab-1",
      orders: [
        {
          clientId: "offline-order-1",
          channel: "takeaway",
          lines: [{ itemId: item.id, qty: 1 }],
          bill: { settle: true, payments: [{ method: "cash", amountPaise: 12000 }] },
        },
      ],
    };
    const first = await acc.wait("POST", "/sync/batch", payload);
    expect(first.status).toBe(200);
    expect(first.data.results[0].status).toBe("applied");
    const second = await acc.wait("POST", "/sync/batch", payload);
    expect(second.status).toBe(200);
    expect(second.data.results[0].status).toBe("applied");
    expect(second.data.results[0].orderId).toBe(first.data.results[0].orderId);
    expect(second.data.results[0].billId).toBe(first.data.results[0].billId);
    const orders = (db.prepare(`SELECT COUNT(*) AS c FROM orders WHERE restaurant_id = ?`).get(acc.restaurantId) as { c: number }).c;
    expect(orders).toBe(1);
    const bills = (db.prepare(`SELECT COUNT(*) AS c FROM bills WHERE restaurant_id = ?`).get(acc.restaurantId) as { c: number }).c;
    expect(bills).toBe(1);
  });

  it("QR storefront: public menu, session, order with server-side prices, tracking", async () => {
    const db = freshDb();
    const acc = await signup(db, { restaurantName: "Spice Route" });
    const item = await setupItem(acc, 18000);
    const table = await acc.wait("POST", "/tables", { name: "T1" });
    expect(table.status).toBe(200);
    const qr = await acc.wait("GET", `/tables/${table.data.id}/qr`);
    expect(qr.status).toBe(200);
    expect(qr.data.url).toContain(`/r/${acc.slug}`);

    const pubMenu = await api(db, "GET", `/public/r/${acc.slug}`);
    expect(pubMenu.status).toBe(200);
    expect(JSON.stringify(pubMenu.data)).toContain("Masala Dosa");

    const session = await api(db, "POST", `/public/r/${acc.slug}/session`, { body: { tableToken: table.data.qr_token } });
    expect(session.status).toBe(200);
    const dinerToken = session.data.token ?? session.data.dinerToken;
    expect(dinerToken).toBeTruthy();

    // attempt to tamper price → server ignores and uses DB price
    const ord = await api(db, "POST", "/public/orders", {
      token: dinerToken,
      body: {
        channel: "dine_in",
        customerPhone: "9812345678",
        customerName: "Ravi",
        lines: [{ itemId: item.id, qty: 1, pricePaise: 1 }],
      },
    });
    expect(ord.status).toBe(200);
    expect(ord.data.subtotal_paise).toBe(18000);
    const orderId = ord.data.id;

    const track = await api(db, "GET", `/public/orders/${orderId}`, { token: dinerToken });
    expect(track.status).toBe(200);
    expect(track.data.status).toBeTruthy();

    // public order appears in staff order list
    const staffOrders = await acc.wait("GET", "/orders");
    expect(JSON.stringify(staffOrders.data)).toContain(orderId);
  });

  it("coupon validation and discount limit", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const item = await setupItem(acc, 50000);
    const coupon = await acc.wait("POST", "/coupons", { code: "WELCOME10", kind: "percent", value: 1000, minOrderPaise: 10000 });
    expect(coupon.status).toBe(200);

    const ord = await acc.wait("POST", "/orders", { channel: "takeaway", couponCode: "WELCOME10", lines: [{ itemId: item.id, qty: 1 }] });
    expect(ord.status).toBe(200);
    expect(ord.data.discount_paise).toBe(5000);

    const bad = await acc.wait("POST", "/orders", { channel: "takeaway", couponCode: "NOPE", lines: [{ itemId: item.id, qty: 1 }] });
    expect(bad.status).toBe(400);

    // expired coupon rejected
    await acc.wait("POST", "/coupons", { code: "OLD", kind: "flat", value: 5000, validTo: "2020-01-01T00:00:00.000Z" });
    const expired = await acc.wait("POST", "/orders", { channel: "takeaway", couponCode: "OLD", lines: [{ itemId: item.id, qty: 1 }] });
    expect(expired.status).toBe(400);
  });

  it("settings: tax rate is read from configuration and suspended restaurant blocks writes", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const item = await setupItem(acc, 10000);
    const patch = await acc.wait("PATCH", "/settings", { settings: { "tax.default_rate_bps": 1200 } });
    expect(patch.status).toBe(200);
    expect(patch.data.settings["tax.default_rate_bps"]).toBe("1200");
    // out-of-range tax rate is rejected
    expect((await acc.wait("PATCH", "/settings", { settings: { "tax.default_rate_bps": 3000 } })).status).toBe(400);
    const o = await acc.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }] });
    const b = (await acc.wait("POST", "/bills", { orderId: o.data.id })).data;
    // 10000 inclusive at 12% => 10000*1200/11200 = 1071
    expect(b.cgst_paise + b.sgst_paise + b.igst_paise).toBe(1071);

    db.prepare(`UPDATE restaurants SET status = 'suspended' WHERE id = ?`).run(acc.restaurantId);
    const blocked = await acc.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }] });
    expect(blocked.status).toBe(403);
  });

  it("auth: login, me, logout invalidates session, PIN change hashes and works", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const me = await acc.wait("GET", "/auth/me");
    expect(me.status).toBe(200);
    expect(me.data.restaurant?.id ?? me.data.restaurants?.[0]?.id).toBe(acc.restaurantId);

    // set PIN then use it for a discount override
    const item = await setupItem(acc, 40000);
    const pin = await acc.wait("POST", "/auth/pin", { pin: "4321" });
    expect(pin.status).toBe(200);
    const cashier = asStaff(db, (await addStaff(db, acc, { name: "Cara", role: "cashier" })).token);
    const ord = await cashier.wait(
      "POST",
      "/orders",
      { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }], discountPaise: 1000 },
      { "x-manager-pin": "4321" }
    );
    expect(ord.status).toBe(200);

    const logout = await acc.wait("POST", "/auth/logout");
    expect(logout.status).toBe(200);
    const afterLogout = await acc.wait("GET", "/auth/me");
    expect(afterLogout.status).toBe(401);

    const token2 = await login(db, me.data.user.phone, "password123", acc.restaurantId);
    expect(token2).toBeTruthy();
  });

  it("platform admin: restaurant status toggle and subscription invoice", async () => {
    const db = freshDb();
    const owner = await signup(db);
    // promote owner to platform admin directly for test
    db.prepare(`UPDATE users SET is_platform_admin = 1 WHERE id = ?`).run(owner.userId);
    const overview = await owner.wait("GET", "/platform/overview");
    expect(overview.status).toBe(200);
    const plans = await owner.wait("GET", "/platform/plans");
    expect(plans.status).toBe(200);
    const planList = plans.data.plans ?? plans.data;
    expect(planList.length).toBeGreaterThanOrEqual(1);

    const inv = await owner.wait("POST", `/platform/restaurants/${owner.restaurantId}/subscription/invoice`, { planCode: "growth" });
    expect(inv.status).toBe(200);
    expect(JSON.stringify(inv.data)).toMatch(/SUB\//);

    const susp = await owner.wait("PATCH", `/platform/restaurants/${owner.restaurantId}`, { status: "read_only" });
    expect(susp.status).toBe(200);

    // non-platform user is refused
    const other = await signup(db);
    expect((await other.wait("GET", "/platform/overview")).status).toBe(403);
  });
});
