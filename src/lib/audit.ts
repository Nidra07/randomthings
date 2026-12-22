import { type DB, newId, nowIso } from "./db";

export type AuditInput = {
  restaurantId: string;
  outletId?: string | null;
  actorUserId?: string | null;
  actorRole?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  ip?: string | null;
};

export function writeAudit(db: DB, input: AuditInput): void {
  db.prepare(
    `INSERT INTO audit_log (id, restaurant_id, outlet_id, actor_user_id, actor_role, action, entity_type, entity_id, before_json, after_json, reason, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    newId(),
    input.restaurantId,
    input.outletId ?? null,
    input.actorUserId ?? null,
    input.actorRole ?? null,
    input.action,
    input.entityType ?? null,
    input.entityId ?? null,
    input.before === undefined ? null : JSON.stringify(input.before),
    input.after === undefined ? null : JSON.stringify(input.after),
    input.reason ?? null,
    input.ip ?? null,
    nowIso()
  );
}

export function notify(
  db: DB,
  input: { restaurantId: string; outletId?: string | null; type: string; title: string; body?: string }
): void {
  db.prepare(
    `INSERT INTO notifications (id, restaurant_id, outlet_id, type, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(newId(), input.restaurantId, input.outletId ?? null, input.type, input.title, input.body ?? "", nowIso());
}

export function nextSequence(db: DB, restaurantId: string, outletId: string, name: string): number {
  db.prepare(
    `INSERT INTO sequences (restaurant_id, outlet_id, name, value) VALUES (?, ?, ?, 1)
     ON CONFLICT(restaurant_id, outlet_id, name) DO UPDATE SET value = value + 1`
  ).run(restaurantId, outletId, name);
  const row = db
    .prepare(`SELECT value FROM sequences WHERE restaurant_id = ? AND outlet_id = ? AND name = ?`)
    .get(restaurantId, outletId, name) as { value: number };
  return row.value;
}
