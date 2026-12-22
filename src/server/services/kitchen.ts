import { newId, nowIso, tx, type DB } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";

export const STATION_KINDS = ["kitchen", "bar", "grill", "dessert", "beverage", "other"] as const;
export const PRINTER_TYPES = ["usb", "bt", "network"] as const;

export function stationPrinter(
  db: DB,
  restaurantId: string,
  outletId: string,
  stationId: string | null
): { id: string; name: string; paper_width_mm: number; type: string } | undefined {
  if (!stationId) return undefined;
  return db
    .prepare(
      `SELECT id, name, paper_width_mm, type FROM printers
       WHERE restaurant_id = ? AND outlet_id = ? AND station_id = ? AND active = 1
       ORDER BY created_at ASC LIMIT 1`
    )
    .get(restaurantId, outletId, stationId) as { id: string; name: string; paper_width_mm: number; type: string } | undefined;
}

export function createStation(
  db: DB,
  restaurantId: string,
  outletId: string,
  input: { name: string; kind: (typeof STATION_KINDS)[number]; active?: boolean; categoryIds?: string[] }
) {
  const categoryIds = [...new Set(input.categoryIds ?? [])];
  return tx(db, () => {
    if (categoryIds.length) {
      const rows = db
        .prepare(
          `SELECT id FROM categories WHERE restaurant_id = ? AND deleted_at IS NULL AND id IN (${categoryIds.map(() => "?").join(",")})`
        )
        .all(restaurantId, ...categoryIds) as { id: string }[];
      if (rows.length !== categoryIds.length) throw badRequest("One or more categories are invalid");
    }
    const id = newId();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO stations (id, restaurant_id, outlet_id, name, kind, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, restaurantId, outletId, input.name, input.kind, input.active === false ? 0 : 1, ts, ts);
    if (categoryIds.length) {
      db.prepare(
        `UPDATE categories SET station_id = ?, updated_at = ? WHERE restaurant_id = ? AND id IN (${categoryIds.map(() => "?").join(",")})`
      ).run(id, ts, restaurantId, ...categoryIds);
    }
    return { ...(db.prepare(`SELECT * FROM stations WHERE id = ?`).get(id) as Record<string, unknown>), category_ids: categoryIds };
  });
}

export function createPrinter(
  db: DB,
  restaurantId: string,
  outletId: string,
  input: {
    name: string;
    type: (typeof PRINTER_TYPES)[number];
    paperWidthMm: 58 | 80;
    stationId: string;
    address?: string;
    active?: boolean;
  }
) {
  const station = db
    .prepare(`SELECT id FROM stations WHERE id = ? AND restaurant_id = ? AND outlet_id = ?`)
    .get(input.stationId, restaurantId, outletId);
  if (!station) throw notFound("Station not found");
  const id = newId();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO printers (id, restaurant_id, outlet_id, station_id, name, type, paper_width_mm, address, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    restaurantId,
    outletId,
    input.stationId,
    input.name,
    input.type,
    input.paperWidthMm,
    input.address ?? "",
    input.active === false ? 0 : 1,
    ts,
    ts
  );
  return db.prepare(`SELECT * FROM printers WHERE id = ?`).get(id);
}
