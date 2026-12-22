import { type DB } from "@/lib/db";
import { badRequest, conflict } from "@/lib/errors";

export function dayBounds(reservedAt: string): { start: string; end: string } {
  const d = new Date(reservedAt);
  if (Number.isNaN(d.getTime())) throw badRequest("Invalid reservation time");
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString();
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();
  return { start, end };
}

export function slotRemaining(
  db: DB,
  restaurantId: string,
  outletId: string,
  slotId: string,
  reservedAt: string,
  excludeReservationId?: string
): { capacity: number; booked: number; remaining: number } {
  const slot = db
    .prepare(`SELECT * FROM slots WHERE id = ? AND restaurant_id = ? AND outlet_id = ? AND active = 1`)
    .get(slotId, restaurantId, outletId) as { id: string; capacity: number } | undefined;
  if (!slot) throw badRequest("Invalid time slot");
  const { start, end } = dayBounds(reservedAt);
  const rows = db
    .prepare(
      `SELECT COALESCE(SUM(party_size), 0) AS booked FROM reservations
       WHERE restaurant_id = ? AND outlet_id = ? AND slot_id = ? AND reserved_at >= ? AND reserved_at < ?
         AND status NOT IN ('cancelled','no_show') AND (? = '' OR id != ?)`
    )
    .get(restaurantId, outletId, slotId, start, end, excludeReservationId || "", excludeReservationId || "") as { booked: number };
  return { capacity: slot.capacity, booked: rows.booked, remaining: slot.capacity - rows.booked };
}

export function assertSlotCapacity(
  db: DB,
  restaurantId: string,
  outletId: string,
  slotId: string,
  reservedAt: string,
  partySize: number,
  excludeReservationId?: string
): void {
  if (partySize < 1 || partySize > 100) throw badRequest("Party size must be between 1 and 100");
  const r = slotRemaining(db, restaurantId, outletId, slotId, reservedAt, excludeReservationId);
  if (partySize > r.remaining) {
    throw conflict(`Only ${Math.max(0, r.remaining)} seats left in this slot`);
  }
}
