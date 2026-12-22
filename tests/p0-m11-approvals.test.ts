import { describe, it, expect } from "vitest";
import { freshDb, signup, createMenuItem, addStaff, asStaff } from "./helpers";

describe("P0 M11 approvals", () => {
  it("lists pending, denied and approved manager-PIN discount approvals with who/when/why", async () => {
    const db = freshDb();
    const owner = await signup(db);
    const item = await createMenuItem(owner, { name: "Thali", pricePaise: 30000 });
    const cashier = asStaff(db, (await addStaff(db, owner, { name: "Cara Cashier", role: "cashier" })).token);
    await addStaff(db, owner, { name: "Mo Manager", role: "manager", pin: "2468" });

    await cashier.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }], discountPaise: 1000 });
    await cashier.wait(
      "POST",
      "/orders",
      { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }], discountPaise: 1000 },
      { "x-manager-pin": "0000" }
    );
    await cashier.wait(
      "POST",
      "/orders",
      { channel: "takeaway", lines: [{ itemId: item.id, qty: 1 }], discountPaise: 1000 },
      { "x-manager-pin": "2468" }
    );

    const all = await owner.wait("GET", "/approvals");
    expect(all.status).toBe(200);
    expect(all.data.approvals.length).toBeGreaterThanOrEqual(3);
    const statuses = all.data.approvals.map((a: any) => a.status);
    expect(statuses).toContain("pending");
    expect(statuses).toContain("denied");
    expect(statuses).toContain("approved");

    const approved = await owner.wait("GET", "/approvals?status=approved&kind=discount");
    expect(approved.data.approvals.length).toBe(1);
    expect(approved.data.approvals[0]).toMatchObject({
      status: "approved",
      kind: "discount",
      actorName: "Cara Cashier",
      managerName: "Mo Manager",
    });
    expect(approved.data.approvals[0].reason.toLowerCase()).toContain("discount");
    expect(approved.data.approvals[0].createdAt).toBeTruthy();

    const pending = await owner.wait("GET", "/approvals?status=pending");
    expect(pending.data.approvals.length).toBe(1);
    const future = await owner.wait("GET", "/approvals?from=2099-01-01T00:00:00.000Z");
    expect(future.data.approvals.length).toBe(0);

    const cashierRes = await cashier.wait("GET", "/approvals");
    expect(cashierRes.status).toBe(403);
    const badStatus = await owner.wait("GET", "/approvals?status=maybe");
    expect(badStatus.status).toBe(400);
  });
});
