import { describe, it, expect } from "vitest";
import { freshDb, api, signup, createMenuItem, addStaff, asStaff } from "./helpers";

function batchOrder(clientId: string, itemId: string, withPayment = false) {
  return {
    clientId,
    channel: "takeaway" as const,
    customerName: "Offline Guest",
    customerPhone: "9876501234",
    lines: [{ itemId, qty: 1 }],
    bill: withPayment ? { settle: true, payments: [{ method: "cash" as const, amountPaise: 20000 }] } : undefined,
  };
}

describe("P0 M08 offline sync", () => {
  it("duplicate batch replay never duplicates orders, bills or payments", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const item = await createMenuItem(acc, { name: "Paneer Roll", pricePaise: 20000 });
    const payload = {
      batchId: "device-1-batch-001",
      deviceId: "device-1",
      orders: [batchOrder("offline-order-001", item.id, true), batchOrder("offline-order-002", item.id)],
    };

    const first = await acc.wait("POST", "/sync/batch", payload);
    expect(first.status).toBe(200);
    expect(first.data.results.map((r: any) => r.status)).toEqual(["applied", "applied"]);

    const second = await acc.wait("POST", "/sync/batch", payload);
    expect(second.status).toBe(200);
    expect(second.data.replayed).toBe(true);
    expect(second.data.batchId).toBe(first.data.batchId);

    const count = (table: string) =>
      (db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE restaurant_id = ?`).get(acc.restaurantId) as { c: number }).c;
    expect(count("orders")).toBe(2);
    expect(count("bills")).toBe(1);
    expect(count("payments")).toBe(1);
    expect(count("sync_batches")).toBe(1);
  });

  it("out-of-order batches and replayed client IDs stay idempotent", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const item = await createMenuItem(acc, { name: "Chai", pricePaise: 20000 });

    const later = await acc.wait("POST", "/sync/batch", {
      batchId: "batch-b",
      orders: [batchOrder("client-z-later", item.id), batchOrder("client-a-earlier", item.id)],
    });
    expect(later.status).toBe(200);
    const earlier = await acc.wait("POST", "/sync/batch", {
      batchId: "batch-a",
      orders: [batchOrder("client-a-earlier", item.id)],
    });
    expect(earlier.status).toBe(200);
    expect(earlier.data.results[0].status).toBe("applied");
    expect(earlier.data.results[0].orderId).toBe(later.data.results[1].orderId);

    const orders = db.prepare(`SELECT idempotency_key FROM orders WHERE restaurant_id = ? ORDER BY idempotency_key`).all(acc.restaurantId) as {
      idempotency_key: string;
    }[];
    expect(orders.map((o) => o.idempotency_key)).toEqual(["client-a-earlier", "client-z-later"]);
  });

  it("two devices pull the same outlet-scoped changes and advance independently", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const item = await createMenuItem(acc, { name: "Filter Coffee", pricePaise: 20000 });
    const pushed = await acc.wait("POST", "/sync/batch", {
      batchId: "batch-device-a",
      orders: [batchOrder("sync-order-001", item.id, true)],
    });
    expect(pushed.status).toBe(200);

    const deviceA1 = await acc.wait("GET", "/sync/changes?since=0");
    const deviceB1 = await acc.wait("GET", "/sync/changes?since=0");
    expect(deviceA1.status).toBe(200);
    expect(deviceB1.status).toBe(200);
    expect(deviceA1.data.nextCursor).toBe(deviceB1.data.nextCursor);
    expect(deviceA1.data.changes.map((x: any) => x.seq)).toEqual(deviceB1.data.changes.map((x: any) => x.seq));
    const types = deviceA1.data.changes.map((x: any) => x.entityType);
    expect(types).toContain("menu_item");
    expect(types).toContain("order");
    expect(types).toContain("bill");
    expect(types).toContain("payment");
    const billChange = deviceA1.data.changes.find((x: any) => x.entityType === "bill");
    expect(billChange.operation).toBe("upsert");
    expect(billChange.data.id).toBe(pushed.data.results[0].billId);

    const deviceA2 = await acc.wait("GET", `/sync/changes?since=${deviceA1.data.nextCursor}`);
    expect(deviceA2.data.changes).toEqual([]);
    expect(deviceA2.data.nextCursor).toBe(deviceA1.data.nextCursor);

    await createMenuItem(acc, { name: "Cold Coffee", pricePaise: 30000 });
    const deviceB2 = await acc.wait("GET", `/sync/changes?since=${deviceB1.data.nextCursor}`);
    expect(deviceB2.data.changes.some((x: any) => x.entityType === "menu_item")).toBe(true);
    expect(deviceB2.data.changes.every((x: any) => x.seq > Number(deviceB1.data.nextCursor))).toBe(true);
  });

  it("sync pull requires auth and validates cursor", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const staff = asStaff(db, (await addStaff(db, acc, { name: "Kitchen", role: "kitchen" })).token);
    expect((await staff.wait("GET", "/sync/changes")).status).toBe(200);
    const unauth = await api(db, "GET", "/sync/changes");
    expect(unauth.status).toBe(401);
    const bad = await acc.wait("GET", "/sync/changes?since=-1");
    expect(bad.status).toBe(400);
    expect(bad.error.code).toBe("bad_request");
  });
});
