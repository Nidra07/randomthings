export const ROLES = ["owner", "manager", "cashier", "waiter", "kitchen"] as const;
export type Role = (typeof ROLES)[number];

export type Perm = "Y" | "P" | "-";

export const ACTIONS = [
  "dashboard.view",
  "orders.view",
  "orders.create",
  "orders.update_status",
  "orders.cancel",
  "orders.discount",
  "billing.bill",
  "billing.split",
  "billing.settle",
  "billing.refund",
  "billing.void",
  "tables.manage",
  "menu.manage",
  "inventory.view",
  "inventory.manage",
  "reservations.manage",
  "customers.view",
  "customers.manage",
  "staff.view",
  "staff.manage",
  "reports.view",
  "reports.finance",
  "settings.manage",
  "audit.view",
  "cash.manage",
  "kitchen.kds",
  "delivery.manage",
  "platform.manage",
] as const;
export type Action = (typeof ACTIONS)[number];

const Y: Perm = "Y";
const P: Perm = "P";
const N: Perm = "-";

const MATRIX: Record<Action, Record<Role, Perm>> = {
  "dashboard.view": { owner: Y, manager: Y, cashier: Y, waiter: Y, kitchen: Y },
  "orders.view": { owner: Y, manager: Y, cashier: Y, waiter: Y, kitchen: Y },
  "orders.create": { owner: Y, manager: Y, cashier: Y, waiter: Y, kitchen: N },
  "orders.update_status": { owner: Y, manager: Y, cashier: Y, waiter: P, kitchen: Y },
  "orders.cancel": { owner: Y, manager: Y, cashier: P, waiter: N, kitchen: N },
  "orders.discount": { owner: Y, manager: Y, cashier: P, waiter: N, kitchen: N },
  "billing.bill": { owner: Y, manager: Y, cashier: Y, waiter: P, kitchen: N },
  "billing.split": { owner: Y, manager: Y, cashier: Y, waiter: N, kitchen: N },
  "billing.settle": { owner: Y, manager: Y, cashier: Y, waiter: N, kitchen: N },
  "billing.refund": { owner: Y, manager: P, cashier: N, waiter: N, kitchen: N },
  "billing.void": { owner: Y, manager: P, cashier: N, waiter: N, kitchen: N },
  "tables.manage": { owner: Y, manager: Y, cashier: Y, waiter: Y, kitchen: N },
  "menu.manage": { owner: Y, manager: Y, cashier: N, waiter: N, kitchen: N },
  "inventory.view": { owner: Y, manager: Y, cashier: N, waiter: N, kitchen: P },
  "inventory.manage": { owner: Y, manager: Y, cashier: N, waiter: N, kitchen: N },
  "reservations.manage": { owner: Y, manager: Y, cashier: Y, waiter: Y, kitchen: N },
  "customers.view": { owner: Y, manager: Y, cashier: Y, waiter: P, kitchen: N },
  "customers.manage": { owner: Y, manager: Y, cashier: N, waiter: N, kitchen: N },
  "staff.view": { owner: Y, manager: Y, cashier: N, waiter: N, kitchen: N },
  "staff.manage": { owner: Y, manager: N, cashier: N, waiter: N, kitchen: N },
  "reports.view": { owner: Y, manager: Y, cashier: N, waiter: N, kitchen: N },
  "reports.finance": { owner: Y, manager: P, cashier: N, waiter: N, kitchen: N },
  "settings.manage": { owner: Y, manager: P, cashier: N, waiter: N, kitchen: N },
  "audit.view": { owner: Y, manager: P, cashier: N, waiter: N, kitchen: N },
  "cash.manage": { owner: Y, manager: Y, cashier: Y, waiter: N, kitchen: N },
  "kitchen.kds": { owner: Y, manager: Y, cashier: N, waiter: N, kitchen: Y },
  "delivery.manage": { owner: Y, manager: Y, cashier: Y, waiter: N, kitchen: N },
  "platform.manage": { owner: N, manager: N, cashier: N, waiter: N, kitchen: N },
};

export function isPlatformAction(action: string): boolean {
  return action.startsWith("platform.");
}

export function permFor(role: string, action: Action, overrides?: Record<string, Perm>): Perm {
  if (isPlatformAction(action)) return N;
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, action)) {
    const o = overrides[action];
    if (o === "Y" || o === "P" || o === "-") return o;
  }
  const r = (ROLES as readonly string[]).includes(role) ? (role as Role) : null;
  if (!r) return N;
  return MATRIX[action][r];
}

export function parseOverrides(json: string | null | undefined): Record<string, Perm> {
  if (!json) return {};
  try {
    const raw = JSON.parse(json) as Record<string, unknown>;
    const out: Record<string, Perm> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (v === "Y" || v === "P" || v === "-") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}
