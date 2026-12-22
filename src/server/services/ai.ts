import { newId, nowIso, type DB } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { assertAiQuota, consumeAiQuota, aiQuotaStatus, type AiFeature } from "./ai-config";
import { getAiProvider, type AiMenuItem, type SuggestionFacts } from "./ai-provider";
import { parseVoiceBillTranscript } from "./voice-bill";
import { loadOutletMenu } from "./voice-bill";
import { writeAttachment } from "./storage";

function tableExists(db: DB, name: string): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name));
}

function insertAiJob(
  db: DB,
  tenant: { restaurantId: string; outletId: string },
  kind: string,
  status: string,
  input: unknown,
  output: unknown
): string {
  const id = newId();
  db.prepare(
    `INSERT INTO ai_jobs (id, restaurant_id, outlet_id, kind, status, input_json, output_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, tenant.restaurantId, tenant.outletId, kind, status, JSON.stringify(input ?? {}), JSON.stringify(output ?? {}), nowIso());
  return id;
}

function liveMenuWithCategories(db: DB, restaurantId: string) {
  const items = loadOutletMenu(db, restaurantId);
  const categories = db
    .prepare(`SELECT id, name FROM categories WHERE restaurant_id = ? AND deleted_at IS NULL ORDER BY sort_order, name`)
    .all(restaurantId) as { id: string; name: string }[];
  return { items, categories };
}

export async function runAiAssist(
  db: DB,
  tenant: { restaurantId: string; outletId: string; userId: string },
  input: { query: string }
) {
  assertAiQuota(db, tenant.restaurantId);
  const menu = liveMenuWithCategories(db, tenant.restaurantId);
  const provider = getAiProvider();
  const result = await provider.assist({ query: input.query, menu: menu.items as AiMenuItem[], categories: menu.categories });
  const jobId = insertAiJob(db, tenant, "assistant", "completed", input, { suggestions: result.suggestions.map((i) => i.id) });
  const usage = consumeAiQuota(db, tenant, "assist", { refId: jobId });
  return { ...result, provider: provider.name, jobId, quota: usage };
}

export async function runAiVoiceBill(
  db: DB,
  tenant: { restaurantId: string; outletId: string; userId: string },
  input: { transcript: string; language?: string }
) {
  assertAiQuota(db, tenant.restaurantId);
  const parsed = parseVoiceBillTranscript(db, tenant.restaurantId, input.transcript);
  const provider = getAiProvider();
  const jobId = insertAiJob(db, tenant, "voice_bill", "draft", input, {
    lineCount: parsed.lines.length,
    unmatchedCount: parsed.unmatched.length,
  });
  const usage = consumeAiQuota(db, tenant, "voice-bill", { refId: jobId });
  return { ...parsed, provider: provider.name, jobId, quota: usage };
}

export async function runAiDishPhoto(
  db: DB,
  tenant: { restaurantId: string; outletId: string; userId: string },
  input: { itemId: string; prompt?: string }
) {
  const item = db
    .prepare(`SELECT id, name, description FROM menu_items WHERE id = ? AND restaurant_id = ? AND deleted_at IS NULL`)
    .get(input.itemId, tenant.restaurantId) as { id: string; name: string; description: string } | undefined;
  if (!item) throw notFound("Menu item not found");
  assertAiQuota(db, tenant.restaurantId);
  const provider = getAiProvider();
  const photo = await provider.generateDishPhoto({ itemName: item.name, description: item.description, prompt: input.prompt });
  const storageKey = `ai-photos/${newId()}.${photo.extension}`;
  const saved = writeAttachment(storageKey, photo.body);
  const attachmentId = newId();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO attachments (id, restaurant_id, outlet_id, owner_type, owner_id, type, storage_key, mime, size_bytes, created_by, created_at, updated_at)
     VALUES (?, ?, ?, 'menu_item', ?, 'ai_dish_photo', ?, ?, ?, ?, ?, ?)`
  ).run(attachmentId, tenant.restaurantId, tenant.outletId, item.id, storageKey, photo.mime, saved.sizeBytes, tenant.userId, ts, ts);
  const jobId = insertAiJob(db, tenant, "dish_photo", "completed", input, { attachmentId, storageKey, illustrative: photo.illustrative });
  const usage = consumeAiQuota(db, tenant, "photos", { refId: jobId });
  return {
    attachment: {
      id: attachmentId,
      ownerType: "menu_item",
      ownerId: item.id,
      type: "ai_dish_photo",
      storageKey,
      mime: photo.mime,
      sizeBytes: saved.sizeBytes,
    },
    illustrative: photo.illustrative,
    provider: photo.provider,
    jobId,
    quota: usage,
  };
}

export function buildSuggestionFacts(db: DB, restaurantId: string, outletId: string): SuggestionFacts {
  let nearExpiry: SuggestionFacts["nearExpiry"] = [];
  if (tableExists(db, "batches")) {
    const cutoff = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);
    nearExpiry = db
      .prepare(
        `SELECT i.name AS ingredientName, b.qty AS qty, i.unit AS unit, b.expiry_date AS expiryDate
         FROM batches b JOIN ingredients i ON i.id = b.ingredient_id
         WHERE b.restaurant_id = ? AND b.outlet_id = ? AND b.qty > 0
           AND b.expiry_date IS NOT NULL AND b.expiry_date <= ?
         ORDER BY b.expiry_date ASC LIMIT 20`
      )
      .all(restaurantId, outletId, cutoff) as SuggestionFacts["nearExpiry"];
  }
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const slowMoving = db
    .prepare(
      `SELECT i.name AS ingredientName, i.stock_qty AS qty, i.unit AS unit
       FROM ingredients i
       WHERE i.restaurant_id = ? AND i.deleted_at IS NULL AND i.active = 1 AND i.stock_qty > 0
         AND NOT EXISTS (
           SELECT 1 FROM stock_movements sm
           WHERE sm.ingredient_id = i.id AND sm.restaurant_id = i.restaurant_id AND sm.delta < 0 AND sm.created_at >= ?
         )
       ORDER BY i.stock_qty DESC LIMIT 10`
    )
    .all(restaurantId, since) as SuggestionFacts["slowMoving"];
  const upsellPairs = db
    .prepare(
      `SELECT CASE WHEN ma.name <= mb.name THEN ma.name ELSE mb.name END AS itemA,
              CASE WHEN ma.name <= mb.name THEN mb.name ELSE ma.name END AS itemB,
              COUNT(*) AS count
       FROM order_lines a JOIN order_lines b
         ON a.order_id = b.order_id AND a.restaurant_id = b.restaurant_id AND a.item_id IS NOT NULL
         AND b.item_id IS NOT NULL AND a.item_id < b.item_id
       JOIN menu_items ma ON ma.id = a.item_id AND ma.restaurant_id = a.restaurant_id
       JOIN menu_items mb ON mb.id = b.item_id AND mb.restaurant_id = b.restaurant_id
       WHERE a.restaurant_id = ?
       GROUP BY a.item_id, b.item_id
       ORDER BY count DESC LIMIT 10`
    )
    .all(restaurantId) as SuggestionFacts["upsellPairs"];
  return { nearExpiry, slowMoving, upsellPairs };
}

export async function runAiSuggestions(
  db: DB,
  tenant: { restaurantId: string; outletId: string; userId: string },
  input: { type?: "all" | "dead_stock" | "upsell" }
) {
  assertAiQuota(db, tenant.restaurantId);
  const facts = buildSuggestionFacts(db, tenant.restaurantId, tenant.outletId);
  const provider = getAiProvider();
  let suggestions = await provider.suggestions(facts);
  if (input.type && input.type !== "all") suggestions = suggestions.filter((s) => (input.type === "dead_stock" ? s.type === "dead_stock" : s.type === "upsell"));
  const jobId = insertAiJob(db, tenant, "suggestions", "draft", input, { count: suggestions.length });
  const usage = consumeAiQuota(db, tenant, "suggestions", { refId: jobId });
  return { suggestions, requiresApproval: true, facts, provider: provider.name, jobId, quota: usage };
}

function decodeUpload(dataBase64: string, maxBytes = 8 * 1024 * 1024): Buffer {
  let raw = dataBase64.trim();
  const comma = raw.indexOf(",");
  if (raw.startsWith("data:") && comma >= 0) raw = raw.slice(comma + 1);
  if (!/^[A-Za-z0-9+/=\s]+$/.test(raw)) throw badRequest("Invalid base64 file data");
  const buf = Buffer.from(raw, "base64");
  if (!buf.length) throw badRequest("File is empty");
  if (buf.byteLength > maxBytes) throw badRequest("File is larger than 8 MB");
  return buf;
}

function storeUpload(db: DB, tenant: { restaurantId: string; outletId: string; userId: string }, fileName: string, mime: string, buf: Buffer, ownerType: string, ownerId: string) {
  const ext = (fileName.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
  const storageKey = `scans/${newId()}.${ext}`;
  const saved = writeAttachment(storageKey, buf);
  const id = newId();
  const ts = nowIso();
  db.prepare(
    `INSERT INTO attachments (id, restaurant_id, outlet_id, owner_type, owner_id, type, storage_key, mime, size_bytes, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, tenant.restaurantId, tenant.outletId, ownerType, ownerId, "scan_upload", storageKey, mime, saved.sizeBytes, tenant.userId, ts, ts);
  return { id, storageKey, sizeBytes: saved.sizeBytes };
}

export async function runMenuScan(
  db: DB,
  tenant: { restaurantId: string; outletId: string; userId: string },
  input: { fileName: string; mime: string; dataBase64: string }
) {
  const buf = decodeUpload(input.dataBase64);
  assertAiQuota(db, tenant.restaurantId, 1);
  const provider = getAiProvider();
  const result = await provider.scanMenu(input);
  if (!result) {
    const jobId = insertAiJob(db, tenant, "menu_scan", "needs_configuration", { fileName: input.fileName, mime: input.mime }, {});
    return {
      status: "needs_configuration" as const,
      message: "Menu scan needs an AI vision provider. Add a provider key and retry, or use CSV import.",
      items: [],
      jobId,
      quota: aiQuotaStatus(db, tenant.restaurantId),
    };
  }
  const jobId = insertAiJob(db, tenant, "menu_scan", "completed", { fileName: input.fileName, mime: input.mime }, { items: result.items.length });
  const upload = storeUpload(db, tenant, input.fileName, input.mime, buf, "ai_scan", jobId);
  const usage = consumeAiQuota(db, tenant, "menu_scan", { refId: jobId });
  return { status: "completed" as const, items: result.items, provider: result.provider, upload, jobId, quota: usage };
}

export async function runPurchaseScan(
  db: DB,
  tenant: { restaurantId: string; outletId: string; userId: string },
  input: { fileName: string; mime: string; dataBase64: string }
) {
  const buf = decodeUpload(input.dataBase64);
  assertAiQuota(db, tenant.restaurantId, 1);
  const provider = getAiProvider();
  const result = await provider.scanPurchase(input);
  if (!result) {
    const jobId = insertAiJob(db, tenant, "purchase_scan", "needs_configuration", { fileName: input.fileName, mime: input.mime }, {});
    return {
      status: "needs_configuration" as const,
      message: "Purchase invoice scan needs an AI vision provider. Add a provider key and retry, or enter the purchase manually.",
      vendorName: null,
      invoiceNumber: null,
      date: null,
      lines: [],
      jobId,
      quota: aiQuotaStatus(db, tenant.restaurantId),
    };
  }
  const jobId = insertAiJob(db, tenant, "purchase_scan", "completed", { fileName: input.fileName, mime: input.mime }, { lines: result.lines.length });
  const upload = storeUpload(db, tenant, input.fileName, input.mime, buf, "ai_scan", jobId);
  const usage = consumeAiQuota(db, tenant, "purchase_scan", { refId: jobId });
  return {
    status: "completed" as const,
    vendorName: result.vendorName ?? null,
    invoiceNumber: result.invoiceNumber ?? null,
    date: result.date ?? null,
    lines: result.lines,
    provider: result.provider,
    upload,
    jobId,
    quota: usage,
  };
}

export function recordAiAudit(db: DB, tenant: { restaurantId: string; outletId: string; userId: string }, feature: AiFeature, summary: string) {
  writeAudit(db, {
    restaurantId: tenant.restaurantId,
    outletId: tenant.outletId,
    actorUserId: tenant.userId,
    action: `ai.${feature}`,
    entityType: "ai",
    entityId: feature,
    reason: summary,
  });
}
