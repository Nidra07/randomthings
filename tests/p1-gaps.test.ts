import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { freshDb, signup, createMenuItem, api } from "./helpers";
import { totpCode } from "@/lib/totp";

describe("M05 combos and menu export", () => {
  it("creates a priced combo, validates children, and exports menu", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const naan = await createMenuItem(acc, { name: "Naan", pricePaise: 5000 });
    const dal = await createMenuItem(acc, { name: "Dal", pricePaise: 20000 });
    const combo = await acc.wait("POST", "/combos", {
      name: "Combo Meal",
      pricePaise: 22000,
      items: [{ itemId: naan.id }, { itemId: dal.id, qty: 2 }],
    });
    expect(combo.status).toBe(200);
    expect(combo.data.price_paise).toBe(22000);
    expect(combo.data.lines).toHaveLength(2);

    const nested = await acc.wait("POST", "/combos", { name: "Bad", pricePaise: 1000, items: [{ itemId: combo.data.id }] });
    expect(nested.status).toBe(400);
    const list = await acc.wait("GET", "/combos");
    expect(list.data.combos).toHaveLength(1);

    const json = await acc.wait("GET", "/menu/export?format=json");
    expect(json.status).toBe(200);
    expect(json.data.items.length).toBe(3);
    const csv = await acc.wait("GET", "/menu/export?format=csv");
    expect(csv.status).toBe(200);
    expect(csv.data).toContain("Combo Meal");

    const other = await signup(db);
    expect((await other.wait("PATCH", `/combos/${combo.data.id}`, { pricePaise: 1 })).status).toBe(404);
  });
});

describe("M06 recipes, units and batches", () => {
  it("stores recipe lines in compatible units and adds stock batches", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const item = await createMenuItem(acc, { name: "Paneer Tikka", pricePaise: 30000 });
    const ing = await acc.wait("POST", "/ingredients", { name: "Paneer", unit: "g", stockQty: 1000 });
    expect(ing.status).toBe(200);
    const recipe = await acc.wait("PUT", `/recipes/${item.id}`, { ingredients: [{ ingredientId: ing.data.id, qty: 0.25, unit: "kg" }] });
    expect(recipe.status).toBe(200);
    expect(recipe.data[0].unit).toBe("kg");
    const badUnit = await acc.wait("PUT", `/recipes/${item.id}`, { ingredients: [{ ingredientId: ing.data.id, qty: 1, unit: "ml" }] });
    expect(badUnit.status).toBe(400);

    const batch = await acc.wait("POST", "/batches", { ingredientId: ing.data.id, batchNo: "B1", qty: 500 });
    expect(batch.status).toBe(200);
    const after = await acc.wait("GET", "/ingredients");
    expect(after.data.find((x: any) => x.id === ing.data.id).stock_qty).toBe(1500);
    const list = await acc.wait("GET", "/batches?expiringWithinDays=7");
    expect(list.status).toBe(200);
  });
});

describe("M12 deposits, M04 proof, M10 notes", () => {
  it("tracks booking deposits and delivery proof and issues credit notes", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const item = await createMenuItem(acc, { name: "Thali", pricePaise: 25000 });
    const slot = await acc.wait("POST", "/slots", { name: "Dinner", startTime: "18:00", endTime: "22:00" });
    const res = await acc.wait("POST", "/reservations", {
      customerName: "Asha",
      phone: "9876543210",
      partySize: 2,
      slotId: slot.data.id,
      reservedAt: "2026-12-25T19:00:00.000Z",
      depositPaise: 50000,
    });
    expect(res.status).toBe(200);
    const deposits = await acc.wait("GET", `/reservations/${res.data.id}/deposits`);
    expect(deposits.data[0].status).toBe("pending");
    const pay = await acc.wait("POST", `/reservations/${res.data.id}/deposits`, { action: "pay", method: "upi" });
    expect(pay.data.status).toBe("paid");
    const refund = await acc.wait("POST", `/reservations/${res.data.id}/deposits`, { action: "refund" });
    expect(refund.data.status).toBe("refunded");

    const order = await acc.wait("POST", "/orders", {
      channel: "delivery",
      customerName: "Ravi",
      customerPhone: "9876543211",
      deliveryAddress: "12 MG Road",
      lines: [{ itemId: item.id, qty: 1 }],
    });
    expect(order.status).toBe(200);
    const delivery = await acc.wait("POST", "/deliveries", { orderId: order.data.id });
    expect(delivery.status).toBe(200);
    const png = Buffer.from(
      "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082",
      "hex"
    );
    const up = await api(db, "POST", "/upload", {
      token: acc.token,
      body: { filename: "proof.png", dataBase64: png.toString("base64") },
    });
    expect(up.status).toBe(200);
    try {
      const rejected = await acc.wait("POST", `/deliveries/${delivery.data.id}/proof`, { kind: "photo", fileUrl: "/proofs/1.jpg", receivedBy: "Ravi" });
      expect(rejected.status).toBe(400);
      const proof = await acc.wait("POST", `/deliveries/${delivery.data.id}/proof`, { kind: "photo", fileUrl: up.data.url, receivedBy: "Ravi" });
      expect(proof.status).toBe(200);
    } finally {
      fs.rmSync(path.join(process.cwd(), "data", "uploads", up.data.name), { force: true });
    }
    expect(db.prepare(`SELECT status FROM deliveries WHERE id = ?`).get(delivery.data.id)).toEqual({ status: "delivered" });

    const bill = await acc.wait("POST", "/bills", { orderId: order.data.id });
    expect(bill.status).toBe(200);

    const res2 = await acc.wait("POST", "/reservations", {
      customerName: "Meera",
      phone: "9876543212",
      partySize: 4,
      slotId: slot.data.id,
      reservedAt: "2026-12-25T20:00:00.000Z",
      depositPaise: 5000,
    });
    await acc.wait("POST", `/reservations/${res2.data.id}/deposits`, { action: "pay" });
    const applied = await acc.wait("POST", `/reservations/${res2.data.id}/deposits`, { action: "apply", billId: bill.data.id });
    expect(applied.status).toBe(200);
    expect(applied.data.status).toBe("applied");
    const appliedAgain = await acc.wait("POST", `/reservations/${res2.data.id}/deposits`, { action: "apply", billId: bill.data.id });
    expect(appliedAgain.status).toBe(200);
    const afterDeposit = await acc.wait("GET", `/bills/${bill.data.id}`);
    expect(afterDeposit.data.paid_paise).toBe(5000);
    expect(afterDeposit.data.payments.filter((p: any) => p.method === "deposit")).toHaveLength(1);
    db.prepare(`UPDATE bills SET status = 'paid' WHERE id = ?`).run(bill.data.id);
    const note = await acc.wait("POST", "/notes", { billId: bill.data.id, type: "credit", amountPaise: 10000, reason: "Cold food" });
    expect(note.status).toBe(200);
    expect(note.data.note_number).toMatch(/^CN\//);
    const tooMuch = await acc.wait("POST", "/notes", { billId: bill.data.id, type: "credit", amountPaise: 99999999, reason: "Too much" });
    expect(tooMuch.status).toBe(400);
    const other = await signup(db);
    expect((await other.wait("POST", "/notes", { billId: bill.data.id, type: "credit", amountPaise: 100, reason: "xx" })).status).toBe(404);
  });
});

describe("M01 invitations and 2FA", () => {
  it("accepts an invitation once and gates login with TOTP or recovery code", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const inv = await owner.wait("POST", "/invitations", { phone: "9123456780", role: "waiter" });
    expect(inv.status).toBe(200);
    const accepted = await api(db, "POST", "/invitations/accept", {
      body: { token: inv.data.token, name: "New Waiter", password: "newpass123" },
    });
    expect(accepted.status).toBe(200);
    expect(accepted.data.role).toBe("waiter");
    const replay = await api(db, "POST", "/invitations/accept", {
      body: { token: inv.data.token, name: "Again", password: "newpass123" },
    });
    expect(replay.status).toBe(404);

    const setup = await owner.wait("POST", "/auth/2fa/setup", {});
    expect(setup.status).toBe(200);
    expect(setup.data.recoveryCodes).toHaveLength(8);
    const enabled = await owner.wait("POST", "/auth/2fa/enable", { code: totpCode(setup.data.secret) });
    expect(enabled.status).toBe(200);
    const email = db.prepare(`SELECT email FROM users WHERE id = ?`).get(owner.userId) as { email: string };
    const noCode = await api(db, "POST", "/auth/login", { body: { identifier: email.email, password: "password123", restaurantId: owner.restaurantId } });
    expect(noCode.status).toBe(401);
    const withCode = await api(db, "POST", "/auth/login", {
      body: { identifier: email.email, password: "password123", restaurantId: owner.restaurantId, totpCode: totpCode(setup.data.secret) },
    });
    expect(withCode.status).toBe(200);
    const withRecovery = await api(db, "POST", "/auth/login", {
      body: { identifier: email.email, password: "password123", restaurantId: owner.restaurantId, recoveryCode: setup.data.recoveryCodes[0] },
    });
    expect(withRecovery.status).toBe(200);
    const reuseRecovery = await api(db, "POST", "/auth/login", {
      body: { identifier: email.email, password: "password123", restaurantId: owner.restaurantId, recoveryCode: setup.data.recoveryCodes[0] },
    });
    expect(reuseRecovery.status).toBe(401);
  });
});

describe("M14 platform flags/expenses and M18 directory", () => {
  it("manages flags and expenses and publishes verified directory listings", async () => {
    const db = freshDb();
    const owner = await signup(db, { restaurantName: "Spice House" });
    const other = await signup(db);
    db.prepare(`UPDATE users SET is_platform_admin = 1 WHERE id = ?`).run(other.userId);
    const flag = await other.wait("PUT", "/platform/feature-flags/new-pos", { enabled: true, rolloutPercent: 50 });
    expect(flag.status).toBe(200);
    expect((await other.wait("GET", "/platform/feature-flags")).data).toHaveLength(1);
    const exp = await other.wait("POST", "/platform/expenses", { category: "hosting", amountPaise: 500000, restaurantId: owner.restaurantId });
    expect(exp.status).toBe(200);
    expect((await other.wait("GET", "/platform/expenses")).data).toHaveLength(1);
    expect((await owner.wait("GET", "/platform/expenses")).status).toBe(403);

    const listing = await owner.wait("PUT", "/directory/listing", { optIn: true, city: "Pune", cuisine: "Indian" });
    expect(listing.status).toBe(200);
    expect(listing.data.verified).toBe(0);
    const ver = await owner.wait("POST", "/verifications", { kind: "fssai", documentUrl: "/docs/fssai.pdf" });
    expect(ver.status).toBe(200);
    const review = await other.wait("PATCH", `/verifications/${ver.data.id}/review`, { status: "verified" });
    expect(review.status).toBe(200);
    const pub = await api(db, "GET", "/directory?city=pune");
    expect(pub.status).toBe(200);
    expect(pub.data).toHaveLength(1);
    expect(pub.data[0].verified).toBe(1);
    const detail = await api(db, "GET", `/directory/${pub.data[0].slug}`);
    expect(detail.status).toBe(200);
    const sitemap = await api(db, "GET", "/sitemap.xml");
    expect(sitemap.status).toBe(200);
    expect(sitemap.data).toContain(pub.data[0].slug);
    expect((await other.wait("GET", "/verifications")).data).toHaveLength(0);
  });
});
