import { describe, it, expect } from "vitest";
import { freshDb, api, signup, createMenuItem } from "./helpers";

async function dinerSession(db: ReturnType<typeof freshDb>, slug: string) {
  const session = await api(db, "POST", `/public/r/${slug}/session`, {});
  return session;
}

describe("P0 M02 persistent carts", () => {
  it("persists cart items with notes/modifiers, expires them and converts on order", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const item = await createMenuItem(acc, { name: "Masala Dosa", pricePaise: 18000 });
    const table = await acc.wait("POST", "/tables", { name: "T1", capacity: 4 });
    const session = await api(db, "POST", `/public/r/${acc.slug}/session`, { body: { tableToken: table.data.qr_token } });
    const token = session.data.token ?? session.data.dinerToken;
    expect(token).toBeTruthy();

    const put = await api(db, "PUT", "/public/cart", {
      token,
      body: {
        items: [{ itemId: item.id, qty: 2, notes: "less spicy" }],
        expiresInMinutes: 60,
      },
    });
    expect(put.status).toBe(200);
    expect(put.data.cart.items[0]).toMatchObject({ itemId: item.id, qty: 2, notes: "less spicy" });
    expect(put.data.cart.tableId).toBe(table.data.id);

    const stored = db.prepare(`SELECT * FROM carts WHERE id = ?`).get(put.data.cart.id) as any;
    expect(stored.session_id).not.toBe(token);
    expect(JSON.parse(stored.items_json)[0].notes).toBe("less spicy");

    const got = await api(db, "GET", "/public/cart", { token });
    expect(got.data.cart.id).toBe(put.data.cart.id);

    const other = await api(db, "GET", "/public/cart", {});
    expect(other.status).toBe(401);

    const order = await api(db, "POST", "/public/orders", {
      token,
      body: { channel: "dine_in", cartId: put.data.cart.id, customerPhone: "9812345678", customerName: "Ravi" },
    });
    expect(order.status).toBe(200);
    expect(order.data.subtotal_paise).toBe(36000);
    const after = await api(db, "GET", "/public/cart", { token });
    expect(after.data.cart).toBeNull();
    const lines = db.prepare(`SELECT qty, notes FROM order_lines WHERE order_id = ?`).all(order.data.id) as any[];
    expect(lines).toEqual([{ qty: 2, notes: "less spicy" }]);
  });

  it("rejects invalid items and blocks ordering from expired carts", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const item = await createMenuItem(acc, { name: "Idli", pricePaise: 6000 });
    const table = await acc.wait("POST", "/tables", { name: "T2", capacity: 2 });
    const session = await api(db, "POST", `/public/r/${acc.slug}/session`, { body: { tableToken: table.data.qr_token } });
    const token = session.data.token ?? session.data.dinerToken;

    const invalid = await api(db, "PUT", "/public/cart", { token, body: { items: [{ itemId: "missing", qty: 1 }] } });
    expect(invalid.status).toBe(400);
    const invalidQty = await api(db, "PUT", "/public/cart", { token, body: { items: [{ itemId: item.id, qty: 0 }] } });
    expect(invalidQty.status).toBe(400);

    const put = await api(db, "PUT", "/public/cart", { token, body: { items: [{ itemId: item.id, qty: 1 }] } });
    db.prepare(`UPDATE carts SET expires_at = ? WHERE id = ?`).run("2020-01-01T00:00:00.000Z", put.data.cart.id);
    const got = await api(db, "GET", "/public/cart", { token });
    expect(got.data.cart).toBeNull();
    const order = await api(db, "POST", "/public/orders", {
      token,
      body: { channel: "dine_in", cartId: put.data.cart.id, customerPhone: "9812345678" },
    });
    expect(order.status).toBe(409);
  });
});
