import { createDb, type DB } from "@/lib/db";
import { handleApi } from "@/server/api";

export const freshDb = (): DB => createDb(":memory:");

export async function api(
  db: DB,
  method: string,
  path: string,
  opts: { token?: string | null; body?: unknown; headers?: Record<string, string>; rawBody?: string } = {}
): Promise<{ status: number; data: any; error: any; res: Response }> {
  const headers: Record<string, string> = { ...(opts.headers || {}) };
  if (opts.token) headers["authorization"] = `Bearer ${opts.token}`;
  let body: string | undefined;
  if (opts.rawBody !== undefined) {
    body = opts.rawBody;
    if (!headers["content-type"]) headers["content-type"] = "application/json";
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers["content-type"] = "application/json";
  }
  const req = new Request(`http://localhost/api/v1${path}`, { method, headers, body });
  const res = await handleApi(req, path, db);
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  if (parsed && typeof parsed === "object" && "data" in parsed) {
    return { status: res.status, data: parsed.data, error: parsed.error ?? null, res };
  }
  if (typeof parsed === "string") return { status: res.status, data: parsed, error: null, res };
  return { status: res.status, data: null, error: parsed?.error ?? parsed, res };
}

export type Wait = (method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<{ status: number; data: any; error: any; res: Response }>;

export type Account = {
  token: string;
  userId: string;
  restaurantId: string;
  outletId: string;
  slug: string;
  wait: Wait;
};

export async function signup(db: DB, overrides: Partial<{ restaurantName: string; ownerName: string; phone: string; email: string; stateCode: string }> = {}): Promise<Account> {
  const suffix = Math.floor(Math.random() * 1e9);
  const payload = {
    restaurantName: overrides.restaurantName || "Test Kitchen",
    ownerName: overrides.ownerName || "Owner",
    phone: overrides.phone || `9${String(suffix).padStart(9, "0")}`,
    email: overrides.email || `owner${suffix}@test.local`,
    password: "password123",
    stateCode: overrides.stateCode || "KA",
  };
  const res = await api(db, "POST", "/auth/signup", { body: payload });
  if (res.status !== 201) throw new Error(`signup failed: ${JSON.stringify(res.error)}`);
  const token = res.data.token;
  return {
    token,
    userId: res.data.user.id,
    restaurantId: res.data.restaurant.id,
    outletId: res.data.outlet.id,
    slug: res.data.slug,
    wait: (method, path, body, headers) => api(db, method, path, { token, body, headers }),
  };
}

export async function createMenuItem(
  account: Account,
  input: { name: string; pricePaise: number; taxRateBps?: number; categoryId?: string | null; kind?: string }
): Promise<any> {
  const res = await account.wait("POST", "/menu/items", {
    name: input.name,
    pricePaise: input.pricePaise,
    taxRateBps: input.taxRateBps ?? null,
    categoryId: input.categoryId ?? null,
    kind: input.kind ?? "veg",
  });
  if (res.status !== 200) throw new Error(`create item failed: ${JSON.stringify(res.error)}`);
  return res.data;
}

export async function login(db: DB, phone: string, password: string, restaurantId?: string): Promise<string> {
  const res = await api(db, "POST", "/auth/login", { body: { identifier: phone, password, restaurantId } });
  if (res.status !== 200) throw new Error(`login failed: ${JSON.stringify(res.error)}`);
  return res.data.token;
}

export type StaffMember = { token: string; membershipId: string; userId: string; phone: string };

export async function addStaff(
  db: DB,
  owner: Account,
  input: { name: string; role: "manager" | "cashier" | "waiter" | "kitchen" | "owner"; phone?: string; pin?: string; password?: string }
): Promise<StaffMember> {
  const phone = input.phone || `8${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
  const password = input.password || "staffpass123";
  const created = await owner.wait("POST", "/staff", {
    name: input.name,
    phone,
    password,
    role: input.role,
    pin: input.pin,
  });
  if (created.status !== 200) throw new Error(`add staff failed: ${JSON.stringify(created.error)}`);
  const token = await login(db, phone, password, owner.restaurantId);
  return { token, membershipId: created.data.id, userId: created.data.user_id, phone };
}

export function asStaff(db: DB, token: string): { token: string; wait: Wait } {
  return { token, wait: (method, path, body, headers) => api(db, method, path, { token, body, headers }) };
}
