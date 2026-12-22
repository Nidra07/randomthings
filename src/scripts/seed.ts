import { createDb, defaultDbPath, type DB, nowIso } from "@/lib/db";
import { hashSecret } from "@/lib/crypto";
import { seedDefaultSettings } from "@/lib/settings";
import { DEMO_ACCOUNTS, DEMO_PLATFORM_ACCOUNT, DEMO_RESTAURANTS, demoPassword } from "@/lib/demo-accounts";
import { seedPlans } from "@/server/services/restaurant";
import { createOrder, setOrderStatus } from "@/server/services/orders";
import { createBill, recordPaymentForBill } from "@/server/services/billing";
import { adjustStock } from "@/server/services/inventory";

type MenuItemSeed = {
  id: string;
  category: string;
  name: string;
  description: string;
  pricePaise: number;
  kind: "veg" | "non_veg";
};

type OrderSeed = {
  key: string;
  channel: "dine_in" | "takeaway";
  source: "pos" | "qr";
  table?: string;
  lines: [string, number][];
  customerName?: string;
  customerPhone?: string;
  flow: string[];
  bill?: { method: "cash" | "upi" | "card"; pay: boolean };
};

type RestaurantSeed = {
  key: string;
  planStatus: "active" | "trial";
  stationId: string;
  staff: { key: string; name: string; email: string; phone: string; role: "manager" | "cashier" }[];
  areas: { name: string; tables: { name: string; capacity: number }[] }[];
  categories: string[];
  items: MenuItemSeed[];
  ingredients: { key: string; name: string; unit: string; qty: number; threshold: number; costPaise: number }[];
  customers: { name: string; phone: string; visits: number; spendPaise: number; points: number }[];
  orders: OrderSeed[];
};

const DETAILS: Record<string, RestaurantSeed> = {
  "spice-route-kitchen": {
    key: "spice",
    planStatus: "active",
    stationId: "seed-station-spice",
    staff: [
      { key: "manager", name: "Vikram Nair", email: DEMO_ACCOUNTS[1].identifier, phone: "9800000111", role: "manager" },
      { key: "cashier", name: "Meera Joshi", email: DEMO_ACCOUNTS[2].identifier, phone: "9800000112", role: "cashier" },
    ],
    areas: [
      {
        name: "Ground Floor",
        tables: [
          { name: "T1", capacity: 4 },
          { name: "T2", capacity: 4 },
          { name: "T3", capacity: 2 },
          { name: "T4", capacity: 2 },
        ],
      },
      {
        name: "Terrace",
        tables: [
          { name: "T5", capacity: 6 },
          { name: "T6", capacity: 4 },
        ],
      },
    ],
    categories: ["Starters", "Mains", "Breads", "Beverages", "Desserts"],
    items: [
      { id: "spice-paneer-tikka", category: "Starters", name: "Paneer Tikka", description: "Charred cottage cheese, mint chutney", pricePaise: 32000, kind: "veg" },
      { id: "spice-chicken-65", category: "Starters", name: "Chicken 65", description: "Crisp curry-leaf fried chicken", pricePaise: 36000, kind: "non_veg" },
      { id: "spice-masala-papad", category: "Starters", name: "Masala Papad", description: "Roasted papad, onion and tomato", pricePaise: 9000, kind: "veg" },
      { id: "spice-butter-chicken", category: "Mains", name: "Butter Chicken", description: "Tandoori chicken in tomato butter gravy", pricePaise: 42000, kind: "non_veg" },
      { id: "spice-dal-makhani", category: "Mains", name: "Dal Makhani", description: "Slow-cooked black lentils and cream", pricePaise: 28000, kind: "veg" },
      { id: "spice-paneer-masala", category: "Mains", name: "Paneer Butter Masala", description: "Paneer in silky tomato masala", pricePaise: 32000, kind: "veg" },
      { id: "spice-veg-biryani", category: "Mains", name: "Veg Dum Biryani", description: "Fragrant basmati, seasonal vegetables", pricePaise: 30000, kind: "veg" },
      { id: "spice-chicken-biryani", category: "Mains", name: "Chicken Biryani", description: "Hyderabadi style with raita", pricePaise: 38000, kind: "non_veg" },
      { id: "spice-butter-naan", category: "Breads", name: "Butter Naan", description: "Tandoori naan brushed with butter", pricePaise: 6000, kind: "veg" },
      { id: "spice-garlic-naan", category: "Breads", name: "Garlic Naan", description: "Naan with roasted garlic and coriander", pricePaise: 7500, kind: "veg" },
      { id: "spice-tandoori-roti", category: "Breads", name: "Tandoori Roti", description: "Whole wheat tandoori roti", pricePaise: 4500, kind: "veg" },
      { id: "spice-masala-chai", category: "Beverages", name: "Masala Chai", description: "Cardamom and ginger tea", pricePaise: 6000, kind: "veg" },
      { id: "spice-sweet-lassi", category: "Beverages", name: "Sweet Lassi", description: "Thick curd lassi", pricePaise: 9000, kind: "veg" },
      { id: "spice-lime-soda", category: "Beverages", name: "Fresh Lime Soda", description: "Sweet or salted", pricePaise: 8000, kind: "veg" },
      { id: "spice-gulab-jamun", category: "Desserts", name: "Gulab Jamun", description: "Two warm jamuns in syrup", pricePaise: 11000, kind: "veg" },
    ],
    ingredients: [
      { key: "paneer", name: "Paneer", unit: "g", qty: 600, threshold: 1000, costPaise: 45 },
      { key: "chicken", name: "Chicken", unit: "g", qty: 4500, threshold: 1500, costPaise: 28 },
      { key: "basmati", name: "Basmati Rice", unit: "g", qty: 9000, threshold: 2000, costPaise: 12 },
      { key: "flour", name: "Wheat Flour", unit: "g", qty: 12000, threshold: 3000, costPaise: 5 },
      { key: "butter", name: "Butter", unit: "g", qty: 1800, threshold: 1000, costPaise: 55 },
      { key: "milk", name: "Milk", unit: "ml", qty: 5000, threshold: 2000, costPaise: 6 },
      { key: "tea", name: "Tea Leaves", unit: "g", qty: 400, threshold: 200, costPaise: 40 },
      { key: "sugar", name: "Sugar", unit: "g", qty: 5000, threshold: 1000, costPaise: 4 },
    ],
    customers: [
      { name: "Sneha Kapoor", phone: "9845012345", visits: 7, spendPaise: 642000, points: 642 },
      { name: "Arjun Mehta", phone: "9845012346", visits: 3, spendPaise: 215000, points: 215 },
      { name: "Kavya Iyer", phone: "9845012347", visits: 12, spendPaise: 1640000, points: 1640 },
      { name: "Rahul Verma", phone: "9845012348", visits: 1, spendPaise: 48000, points: 48 },
    ],
    orders: [
      {
        key: "spice-order-1",
        channel: "dine_in",
        source: "pos",
        table: "T2",
        lines: [["spice-butter-chicken", 1], ["spice-butter-naan", 2], ["spice-masala-chai", 1]],
        flow: [],
      },
      {
        key: "spice-order-2",
        channel: "dine_in",
        source: "pos",
        table: "T1",
        lines: [["spice-chicken-biryani", 2], ["spice-sweet-lassi", 2], ["spice-gulab-jamun", 1]],
        flow: ["accepted", "preparing", "ready", "completed"],
        bill: { method: "upi", pay: true },
      },
      {
        key: "spice-order-3",
        channel: "takeaway",
        source: "pos",
        lines: [["spice-paneer-tikka", 1], ["spice-garlic-naan", 2], ["spice-lime-soda", 1]],
        customerName: "Priya Menon",
        customerPhone: "9811102233",
        flow: ["accepted", "preparing", "ready"],
        bill: { method: "cash", pay: false },
      },
      {
        key: "spice-order-4",
        channel: "dine_in",
        source: "qr",
        table: "T5",
        lines: [["spice-dal-makhani", 1], ["spice-tandoori-roti", 2]],
        flow: ["preparing"],
      },
    ],
  },
  "coastal-catch": {
    key: "coastal",
    planStatus: "trial",
    stationId: "seed-station-coastal",
    staff: [],
    areas: [
      {
        name: "Dining Hall",
        tables: [
          { name: "T1", capacity: 4 },
          { name: "T2", capacity: 4 },
          { name: "T3", capacity: 2 },
          { name: "T4", capacity: 6 },
        ],
      },
    ],
    categories: ["Starters", "Mains", "Beverages"],
    items: [
      { id: "coastal-prawn-koliwada", category: "Starters", name: "Prawn Koliwada", description: "Crisp Malvani spiced prawns", pricePaise: 52000, kind: "non_veg" },
      { id: "coastal-bombil-fry", category: "Starters", name: "Bombil Fry", description: "Semolina crusted Bombay duck", pricePaise: 44000, kind: "non_veg" },
      { id: "coastal-fish-thali", category: "Mains", name: "Fish Thali", description: "Surmai fry, rice, sol kadhi, bhakri", pricePaise: 46000, kind: "non_veg" },
      { id: "coastal-prawn-curry", category: "Mains", name: "Prawn Curry Rice", description: "Coconut curry with steamed rice", pricePaise: 48000, kind: "non_veg" },
      { id: "coastal-chicken-xacuti", category: "Mains", name: "Chicken Xacuti", description: "Goan roasted coconut masala", pricePaise: 44000, kind: "non_veg" },
      { id: "coastal-kokum-curry", category: "Mains", name: "Veg Kokum Curry", description: "Seasonal vegetables, kokum and coconut", pricePaise: 32000, kind: "veg" },
      { id: "coastal-sol-kadhi", category: "Beverages", name: "Sol Kadhi", description: "Kokum and coconut milk", pricePaise: 9000, kind: "veg" },
      { id: "coastal-kokum-sharbat", category: "Beverages", name: "Kokum Sharbat", description: "Chilled sweet kokum drink", pricePaise: 8000, kind: "veg" },
    ],
    ingredients: [
      { key: "fish", name: "Surmai Fish", unit: "g", qty: 6000, threshold: 2000, costPaise: 35 },
      { key: "prawns", name: "Prawns", unit: "g", qty: 800, threshold: 1500, costPaise: 60 },
      { key: "coconut", name: "Coconut", unit: "pcs", qty: 40, threshold: 10, costPaise: 3000 },
      { key: "rice", name: "Rice", unit: "g", qty: 8000, threshold: 2000, costPaise: 10 },
    ],
    customers: [
      { name: "Nikhil Desai", phone: "9820011223", visits: 5, spendPaise: 540000, points: 540 },
      { name: "Farah Khan", phone: "9820011224", visits: 2, spendPaise: 130000, points: 130 },
    ],
    orders: [
      {
        key: "coastal-order-1",
        channel: "dine_in",
        source: "pos",
        table: "T1",
        lines: [["coastal-fish-thali", 2], ["coastal-sol-kadhi", 2]],
        flow: ["accepted", "preparing", "ready", "completed"],
        bill: { method: "card", pay: true },
      },
      {
        key: "coastal-order-2",
        channel: "takeaway",
        source: "pos",
        lines: [["coastal-prawn-koliwada", 1], ["coastal-kokum-sharbat", 1]],
        customerName: "Nikhil Desai",
        customerPhone: "9820011223",
        flow: [],
      },
    ],
  },
};

function ensureUser(
  db: DB,
  id: string,
  input: { name: string; email: string; phone: string; passwordHash: string; isPlatformAdmin?: number }
): string {
  const existing = db
    .prepare(`SELECT id FROM users WHERE email = ? OR phone = ?`)
    .get(input.email, input.phone) as { id: string } | undefined;
  if (existing) {
    db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(input.passwordHash, nowIso(), existing.id);
    return existing.id;
  }
  const ts = nowIso();
  db.prepare(
    `INSERT INTO users (id, name, email, phone, password_hash, is_platform_admin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, input.name, input.email, input.phone, input.passwordHash, input.isPlatformAdmin ?? 0, ts, ts);
  return id;
}

function ensureMembership(db: DB, restaurantId: string, userId: string, role: string): void {
  const existing = db
    .prepare(`SELECT id FROM memberships WHERE restaurant_id = ? AND user_id = ?`)
    .get(restaurantId, userId) as { id: string } | undefined;
  if (existing) return;
  const ts = nowIso();
  db.prepare(
    `INSERT INTO memberships (id, restaurant_id, user_id, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(`seed-mem-${restaurantId}-${userId}`, restaurantId, userId, role, ts, ts);
}

function ensureRestaurant(db: DB, cfg: (typeof DEMO_RESTAURANTS)[number], detail: RestaurantSeed) {
  const existing = db.prepare(`SELECT id FROM restaurants WHERE slug = ?`).get(cfg.slug) as { id: string } | undefined;
  const restaurantId = existing?.id ?? `seed-rest-${cfg.slug}`;
  const outletId = `seed-outlet-${cfg.slug}`;
  const ts = nowIso();
  if (!existing) {
    db.prepare(
      `INSERT INTO restaurants (id, name, slug, phone, email, gstin, address, city, state_code, pincode, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
    ).run(restaurantId, cfg.name, cfg.slug, cfg.phone, cfg.email, cfg.gstin, cfg.address, cfg.city, cfg.stateCode, cfg.pincode, ts, ts);
    db.prepare(
      `INSERT INTO outlets (id, restaurant_id, name, address, city, state_code, pincode, gstin, phone, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(outletId, restaurantId, `${cfg.name} - Main`, cfg.address, cfg.city, cfg.stateCode, cfg.pincode, cfg.gstin, cfg.phone, ts, ts);
    seedDefaultSettings(db, restaurantId);
    db.prepare(
      `INSERT INTO settings (id, restaurant_id, outlet_id, key, value, updated_at) VALUES (?, ?, '', 'tax.gstin', ?, ?)
       ON CONFLICT(restaurant_id, outlet_id, key) DO UPDATE SET value = excluded.value`
    ).run(`seed-setting-gstin-${cfg.slug}`, restaurantId, cfg.gstin, ts);
    db.prepare(`INSERT OR IGNORE INTO stations (id, restaurant_id, outlet_id, name, kind) VALUES (?, ?, ?, 'Kitchen', 'kitchen')`).run(
      detail.stationId,
      restaurantId,
      outletId
    );
    const trialEnds = new Date(Date.now() + 14 * 86400_000).toISOString();
    db.prepare(
      `INSERT INTO subscriptions (id, restaurant_id, plan_code, status, trial_ends_at, current_period_start, current_period_end, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(`seed-sub-${cfg.slug}`, restaurantId, cfg.planCode, detail.planStatus, trialEnds, ts, trialEnds, ts, ts);
  }
  return { restaurantId, outletId };
}

export type SeedSummary = {
  restaurants: number;
  users: number;
  tables: number;
  menuItems: number;
  orders: number;
  kots: number;
  bills: number;
  ingredients: number;
  customers: number;
};

export function seedDatabase(db: DB, options: { demoPassword?: string } = {}): SeedSummary {
  const password = options.demoPassword ?? demoPassword();
  if (!password) throw new Error("Set DEMO_PASSWORD (at least 8 characters) before seeding demo accounts.");
  const passwordHash = hashSecret(password);
  const ts = nowIso();

  seedPlans(db);

  ensureUser(db, "seed-user-platform-admin", {
    name: "Restro OS Admin",
    email: DEMO_PLATFORM_ACCOUNT.identifier,
    phone: "9800000100",
    passwordHash,
    isPlatformAdmin: 1,
  });

  for (const cfg of DEMO_RESTAURANTS) {
    const detail = DETAILS[cfg.slug];
    if (!detail) continue;
    const account = DEMO_ACCOUNTS.find((a) => a.identifier === cfg.email);
    const ownerId = ensureUser(db, `seed-user-${cfg.slug}-owner`, {
      name: cfg.ownerName,
      email: cfg.email,
      phone: cfg.phone,
      passwordHash,
    });
    const { restaurantId, outletId } = ensureRestaurant(db, cfg, detail);
    ensureMembership(db, restaurantId, ownerId, account?.role ?? "owner");

    for (const member of detail.staff) {
      const userId = ensureUser(db, `seed-user-${cfg.slug}-${member.key}`, {
        name: member.name,
        email: member.email,
        phone: member.phone,
        passwordHash,
      });
      ensureMembership(db, restaurantId, userId, member.role);
    }

    let areaOrder = 0;
    for (const area of detail.areas) {
      const areaId = `seed-area-${detail.key}-${area.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
      db.prepare(`INSERT OR IGNORE INTO areas (id, restaurant_id, outlet_id, name, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
        areaId,
        restaurantId,
        outletId,
        area.name,
        areaOrder++,
        ts
      );
      for (const table of area.tables) {
        const tableKey = table.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
        db.prepare(
          `INSERT OR IGNORE INTO dining_tables (id, restaurant_id, outlet_id, area_id, name, capacity, status, qr_token, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'free', ?, ?, ?)`
        ).run(`seed-tbl-${detail.key}-${tableKey}`, restaurantId, outletId, areaId, table.name, table.capacity, `seedqr-${detail.key}-${tableKey}`, ts, ts);
      }
    }

    const categoryIds = new Map<string, string>();
    detail.categories.forEach((cat, i) => {
      const id = `seed-cat-${detail.key}-${cat.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
      categoryIds.set(cat, id);
      db.prepare(
        `INSERT OR IGNORE INTO categories (id, restaurant_id, name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(id, restaurantId, cat, i, ts, ts);
    });

    detail.items.forEach((item, i) => {
      db.prepare(
        `INSERT OR IGNORE INTO menu_items
         (id, restaurant_id, category_id, name, description, price_paise, tax_rate_bps, hsn, kind, available, station_id, prep_minutes, sort_order, is_combo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, '996331', ?, 1, ?, 10, ?, 0, ?, ?)`
      ).run(item.id, restaurantId, categoryIds.get(item.category) ?? null, item.name, item.description, item.pricePaise, item.kind, detail.stationId, i, ts, ts);
    });

    for (const ing of detail.ingredients) {
      const ingredientId = `seed-ing-${detail.key}-${ing.key}`;
      db.prepare(
        `INSERT OR IGNORE INTO ingredients (id, restaurant_id, name, unit, stock_qty, low_stock_threshold, cost_paise_per_unit, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, ?, ?, 1, ?, ?)`
      ).run(ingredientId, restaurantId, ing.name, ing.unit, ing.threshold, ing.costPaise, ts, ts);
      const moved = db.prepare(`SELECT id FROM stock_movements WHERE ingredient_id = ? AND reason = 'opening' LIMIT 1`).get(ingredientId);
      if (!moved) {
        adjustStock(db, {
          restaurantId,
          outletId,
          ingredientId,
          delta: ing.qty,
          reason: "opening",
          unitCostPaise: ing.costPaise,
          note: "Seed opening stock",
        });
      }
    }

    for (const c of detail.customers) {
      const tier = c.spendPaise >= 1500000 ? "gold" : c.spendPaise >= 500000 ? "silver" : "new";
      db.prepare(
        `INSERT OR IGNORE INTO customers (id, restaurant_id, name, phone, total_spend_paise, visits, points, tier, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(`seed-cust-${detail.key}-${c.phone}`, restaurantId, c.name, c.phone, c.spendPaise, c.visits, c.points, tier, ts, ts);
    }

    for (const order of detail.orders) {
      const tableId = order.table ? `seed-tbl-${detail.key}-${order.table.toLowerCase()}` : null;
      const created = createOrder(db, restaurantId, outletId, {
        channel: order.channel,
        source: order.source,
        tableId,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        lines: order.lines.map(([itemId, qty]) => ({ itemId, qty })),
        idempotencyKey: `seed-${order.key}`,
        createdBy: order.source === "qr" ? null : ownerId,
        staffPlaced: order.source === "pos",
        gpsOk: true,
      });
      const lifecycle = ["placed", "pending_approval", "accepted", "preparing", "ready", "served", "completed"];
      let latest = created.status;
      for (const status of order.flow) {
        if (lifecycle.indexOf(latest) >= lifecycle.indexOf(status)) continue;
        setOrderStatus(db, restaurantId, outletId, created.id, status, { userId: ownerId, role: "owner" });
        latest = status;
      }
      if (order.bill) {
        const bill = createBill(db, restaurantId, outletId, {
          orderId: created.id,
          idempotencyKey: `seed-bill-${order.key}`,
          createdBy: ownerId,
        });
        if (order.bill.pay && bill.status !== "paid" && bill.status !== "void") {
          const due = bill.total_paise - bill.paid_paise;
          if (due > 0) {
            recordPaymentForBill(db, restaurantId, outletId, bill.id, {
              method: order.bill.method,
              amountPaise: due,
              idempotencyKey: `seed-pay-${order.key}`,
              receivedBy: ownerId,
              role: "owner",
            });
          }
        }
      }
    }
  }

  const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;
  return {
    restaurants: count("restaurants"),
    users: count("users"),
    tables: count("dining_tables"),
    menuItems: count("menu_items"),
    orders: count("orders"),
    kots: count("kots"),
    bills: count("bills"),
    ingredients: count("ingredients"),
    customers: count("customers"),
  };
}

if (process.argv[1] && /seed\.(ts|js)$/.test(process.argv[1])) {
  const db = createDb(defaultDbPath());
  try {
    const summary = seedDatabase(db);
    console.log("Seed complete:", JSON.stringify(summary));
  } finally {
    db.close();
  }
}
