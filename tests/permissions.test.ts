import { describe, expect, it } from "vitest";
import { permFor, parseOverrides, ROLES } from "@/lib/permissions";

describe("permission matrix", () => {
  it("lets owners do everything except platform actions", () => {
    expect(permFor("owner", "staff.manage")).toBe("Y");
    expect(permFor("owner", "billing.refund")).toBe("Y");
    expect(permFor("owner", "platform.manage")).toBe("-");
  });

  it("requires manager PIN for cashier discounts and waiter status changes", () => {
    expect(permFor("cashier", "orders.discount")).toBe("P");
    expect(permFor("waiter", "orders.update_status")).toBe("P");
    expect(permFor("kitchen", "orders.create")).toBe("-");
    expect(permFor("kitchen", "kitchen.kds")).toBe("Y");
  });

  it("denies unknown roles", () => {
    for (const action of ["orders.view", "menu.manage", "reports.view"] as const) {
      expect(permFor("intruder", action)).toBe("-");
    }
  });

  it("keeps platform rights out of owner overrides", () => {
    const overrides = parseOverrides('{"platform.manage":"Y","menu.manage":"-"}');
    expect(permFor("owner", "platform.manage", overrides)).toBe("-");
    expect(permFor("owner", "menu.manage", overrides)).toBe("-");
  });

  it("applies owner overrides per staff member", () => {
    const overrides = parseOverrides('{"reports.view":"Y","billing.settle":"-"}');
    expect(permFor("cashier", "reports.view", overrides)).toBe("Y");
    expect(permFor("cashier", "billing.settle", overrides)).toBe("-");
    expect(permFor("cashier", "orders.create", overrides)).toBe("Y");
  });

  it("drops malformed override values", () => {
    expect(parseOverrides('{"menu.manage":"MAYBE"}')).toEqual({});
    expect(parseOverrides("not json")).toEqual({});
  });

  it("defines a permission for every role and key action", () => {
    for (const role of ROLES) {
      expect(["Y", "P", "-"]).toContain(permFor(role, "orders.view"));
    }
  });
});
