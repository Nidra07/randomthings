import { type DB, newId, nowIso, tx } from "@/lib/db";
import { hashSecret } from "@/lib/crypto";
import { seedDefaultSettings } from "@/lib/settings";
import { writeAudit } from "@/lib/audit";
import { badRequest, conflict } from "@/lib/errors";

export type CreateAccountInput = {
  restaurantName: string;
  ownerName: string;
  email?: string;
  phone: string;
  password: string;
  city?: string;
  stateCode?: string;
  gstin?: string;
  address?: string;
  pincode?: string;
  planCode?: string;
};

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "restaurant";
  return base;
}

export function uniqueSlug(db: DB, name: string): string {
  const base = slugify(name);
  let slug = base;
  let i = 1;
  while (db.prepare(`SELECT 1 FROM restaurants WHERE slug = ?`).get(slug)) {
    i += 1;
    slug = `${base}-${i}`;
  }
  return slug;
}

export function seedPlans(db: DB): void {
  const plans = [
    {
      code: "starter",
      name: "Starter",
      price_paise: 39900,
      features: ["QR ordering", "POS billing & KDS", "GST invoices", "Basic reports", "1 outlet"],
    },
    {
      code: "growth",
      name: "Growth",
      price_paise: 79900,
      features: ["Everything in Starter", "Inventory & recipes", "CRM + loyalty", "Table bookings", "Up to 3 outlets"],
    },
    {
      code: "pro",
      name: "Pro",
      price_paise: 129900,
      features: ["Everything in Growth", "AI menu & insights", "Delivery & riders", "Advanced reports", "Unlimited outlets"],
    },
  ];
  const stmt = db.prepare(
    `INSERT INTO plans (code, name, price_paise, features_json, active) VALUES (?, ?, ?, ?, 1)
     ON CONFLICT(code) DO UPDATE SET name = excluded.name, price_paise = excluded.price_paise, features_json = excluded.features_json`
  );
  for (const p of plans) stmt.run(p.code, p.name, p.price_paise, JSON.stringify(p.features));
}

export function createRestaurantAccount(db: DB, input: CreateAccountInput) {
  if (!input.restaurantName?.trim()) throw badRequest("Restaurant name is required");
  if (!input.ownerName?.trim()) throw badRequest("Owner name is required");
  if (!/^\d{10}$/.test(input.phone || "")) throw badRequest("A valid 10-digit phone is required");
  if (!input.password || input.password.length < 8) throw badRequest("Password must be at least 8 characters");
  if (input.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email)) throw badRequest("Invalid email");

  return tx(db, () => {
    seedPlans(db);
    const existingUser = db
      .prepare(`SELECT * FROM users WHERE phone = ? OR (email IS NOT NULL AND email = ?)`)
      .get(input.phone, input.email || "") as { id: string; password_hash: string } | undefined;

    let userId: string;
    let createdUser = false;
    if (existingUser) {
      userId = existingUser.id;
    } else {
      userId = newId();
      const ts = nowIso();
      db.prepare(
        `INSERT INTO users (id, name, email, phone, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(userId, input.ownerName.trim(), input.email || null, input.phone, hashSecret(input.password), ts, ts);
      createdUser = true;
    }

    const ts = nowIso();
    const restaurantId = newId();
    const slug = uniqueSlug(db, input.restaurantName);
    const stateCode = (input.stateCode || "").trim();
    db.prepare(
      `INSERT INTO restaurants (id, name, slug, phone, email, gstin, address, city, state_code, pincode, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
    ).run(
      restaurantId,
      input.restaurantName.trim(),
      slug,
      input.phone,
      input.email || "",
      input.gstin || null,
      input.address || "",
      input.city || "",
      stateCode,
      input.pincode || "",
      ts,
      ts
    );

    const outletId = newId();
    db.prepare(
      `INSERT INTO outlets (id, restaurant_id, name, address, city, state_code, pincode, gstin, phone, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      outletId,
      restaurantId,
      `${input.restaurantName.trim()} - Main`,
      input.address || "",
      input.city || "",
      stateCode,
      input.pincode || "",
      input.gstin || null,
      input.phone,
      ts,
      ts
    );

    db.prepare(
      `INSERT INTO memberships (id, restaurant_id, user_id, role, pin_hash, created_at, updated_at)
       VALUES (?, ?, ?, 'owner', ?, ?, ?)`
    ).run(newId(), restaurantId, userId, hashSecret("1234"), ts, ts);

    seedDefaultSettings(db, restaurantId);
    if (input.gstin) {
      db.prepare(
        `INSERT INTO settings (id, restaurant_id, outlet_id, key, value, updated_at) VALUES (?, ?, '', 'tax.gstin', ?, ?)
         ON CONFLICT(restaurant_id, outlet_id, key) DO UPDATE SET value = excluded.value`
      ).run(newId(), restaurantId, input.gstin, ts);
    }

    db.prepare(`INSERT INTO stations (id, restaurant_id, outlet_id, name, kind) VALUES (?, ?, ?, 'Kitchen', 'kitchen')`).run(
      newId(),
      restaurantId,
      outletId
    );

    const plan = input.planCode || "growth";
    const trialEnds = new Date(Date.now() + 14 * 86400_000).toISOString();
    db.prepare(
      `INSERT INTO subscriptions (id, restaurant_id, plan_code, status, trial_ends_at, current_period_start, current_period_end, created_at, updated_at)
       VALUES (?, ?, ?, 'trial', ?, ?, ?, ?, ?)`
    ).run(newId(), restaurantId, plan, trialEnds, ts, trialEnds, ts, ts);

    writeAudit(db, {
      restaurantId,
      outletId,
      actorUserId: userId,
      actorRole: "owner",
      action: "restaurant.onboarded",
      entityType: "restaurant",
      entityId: restaurantId,
      after: { name: input.restaurantName, slug },
    });

    return { restaurantId, outletId, userId, slug, createdUser };
  });
}

export function getRestaurantSummary(db: DB, restaurantId: string) {
  const restaurant = db.prepare(`SELECT * FROM restaurants WHERE id = ?`).get(restaurantId);
  const outlets = db.prepare(`SELECT * FROM outlets WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY is_default DESC`).all(restaurantId);
  const subscription = db.prepare(`SELECT * FROM subscriptions WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 1`).get(restaurantId);
  return { restaurant, outlets, subscription };
}
