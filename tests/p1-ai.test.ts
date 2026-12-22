import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { freshDb, signup, createMenuItem, addStaff, asStaff } from "./helpers";
import { setAiProvider, LocalAiProvider, type AiProvider } from "@/server/services/ai-provider";

const originalAttachmentsDir = process.env.ATTACHMENTS_DIR;
const originalQuota = process.env.AI_PLAN_MONTHLY_QUOTAS;

afterEach(() => {
  setAiProvider(null);
  if (originalAttachmentsDir === undefined) delete process.env.ATTACHMENTS_DIR;
  else process.env.ATTACHMENTS_DIR = originalAttachmentsDir;
  if (originalQuota === undefined) delete process.env.AI_PLAN_MONTHLY_QUOTAS;
  else process.env.AI_PLAN_MONTHLY_QUOTAS = originalQuota;
  for (const key of Object.keys(process.env)) if (key.startsWith("AI_QUOTA_")) delete process.env[key];
});

class MockProvider extends LocalAiProvider implements AiProvider {
  name = "mock-provider";
  async scanMenu() {
    return { configured: true as const, items: [{ name: "Scanned Paneer", pricePaise: 22000, category: "Mains" }], provider: this.name };
  }
  async scanPurchase() {
    return {
      configured: true as const,
      vendorName: "Fresh Farms",
      invoiceNumber: "INV-42",
      date: "2026-12-20",
      lines: [{ name: "Paneer", qty: 5, unit: "kg", ratePaise: 40000, expiryDate: "2026-12-24" }],
      provider: this.name,
    };
  }
  async generateDishPhoto() {
    return { body: Buffer.from("<svg>mock</svg>"), mime: "image/svg+xml", extension: "svg", illustrative: true, provider: this.name };
  }
}

describe("P1 M17 AI layer", () => {
  it("parses Hindi/Hinglish/English voice transcripts into a draft with confidence and unmatched items", async () => {
    const db = freshDb();
    const acc = await signup(db);
    await createMenuItem(acc, { name: "Butter Naan", pricePaise: 5000 });
    await createMenuItem(acc, { name: "Dal Makhani", pricePaise: 28000 });

    const res = await acc.wait("POST", "/ai/voice-bill", {
      transcript: "2 butter naan, 1 dal makhani, kam spicy, ek mystery soup",
      language: "hinglish",
    });
    expect(res.status).toBe(200);
    expect(res.data.submitted).toBe(false);
    expect(res.data.requiresConfirmation).toBe(true);
    expect(res.data.lines.length).toBe(2);
    expect(res.data.lines[0]).toMatchObject({ name: "Butter Naan", qty: 2 });
    expect(res.data.lines[1]).toMatchObject({ name: "Dal Makhani", qty: 1 });
    expect(res.data.lines[1].notes).toContain("less spicy");
    expect(res.data.lines.every((l: any) => l.confidence > 0.5)).toBe(true);
    expect(res.data.unmatched.length).toBe(1);
    expect(res.data.unmatched[0]).toMatchObject({ qty: 1, reason: "unknown_dish" });
    const orderCount = (db.prepare(`SELECT COUNT(*) AS c FROM orders WHERE restaurant_id = ?`).get(acc.restaurantId) as { c: number }).c;
    expect(orderCount).toBe(0);
    const usage = db.prepare(`SELECT feature, units, period FROM ai_usage WHERE restaurant_id = ?`).all(acc.restaurantId) as any[];
    expect(usage.length).toBe(1);
    expect(usage[0]).toMatchObject({ feature: "voice-bill", units: 1 });
    expect(usage[0].period).toMatch(/^\d{4}-\d{2}$/);
  });

  it("enforces configurable plan quotas from ai_usage with a 429 error", async () => {
    const db = freshDb();
    const acc = await signup(db);
    await createMenuItem(acc, { name: "Paneer Tikka", pricePaise: 26000 });
    const plan = (db.prepare(`SELECT plan_code FROM subscriptions WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 1`).get(acc.restaurantId) as {
      plan_code: string;
    }).plan_code;
    process.env.AI_PLAN_MONTHLY_QUOTAS = JSON.stringify({ [plan]: 1 });
    const first = await acc.wait("POST", "/ai/assist", { query: "paneer" });
    expect(first.status).toBe(200);
    expect(first.data.suggestions.some((s: any) => s.name === "Paneer Tikka")).toBe(true);
    const second = await acc.wait("POST", "/ai/assist", { query: "paneer" });
    expect(second.status).toBe(429);
    expect(second.error.code).toBe("ai_quota_exceeded");
    expect(second.error.details.limit).toBe(1);
    expect(second.error.details.used).toBe(1);
  });

  it("swaps the provider for scans/photos and meters menu scan, purchase scan and photos", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const item = await createMenuItem(acc, { name: "Malai Kofta", pricePaise: 32000 });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restro-att-"));
    process.env.ATTACHMENTS_DIR = dir;
    setAiProvider(new MockProvider());
    const file = Buffer.from("fake-image-bytes").toString("base64");

    const menuScan = await acc.wait("POST", "/menu/scan", { fileName: "menu.png", mime: "image/png", dataBase64: file });
    expect(menuScan.status).toBe(200);
    expect(menuScan.data.status).toBe("completed");
    expect(menuScan.data.items[0].name).toBe("Scanned Paneer");
    expect(menuScan.data.provider).toBe("mock-provider");

    const purchaseScan = await acc.wait("POST", "/purchases/scan", { fileName: "invoice.png", mime: "image/png", dataBase64: file });
    expect(purchaseScan.status).toBe(200);
    expect(purchaseScan.data.lines[0].name).toBe("Paneer");
    expect(purchaseScan.data.vendorName).toBe("Fresh Farms");

    const photo = await acc.wait("POST", "/ai/photos", { itemId: item.id, prompt: "warm bowl" });
    expect(photo.status).toBe(200);
    expect(photo.data.attachment.ownerId).toBe(item.id);
    const filePath = path.join(dir, photo.data.attachment.storageKey);
    expect(fs.existsSync(filePath)).toBe(true);
    expect(fs.statSync(filePath).size).toBeGreaterThan(0);

    const features = (db.prepare(`SELECT feature FROM ai_usage WHERE restaurant_id = ? ORDER BY feature`).all(acc.restaurantId) as { feature: string }[]).map(
      (r) => r.feature
    );
    expect(features).toEqual(["menu_scan", "photos", "purchase_scan"]);
    const atts = db.prepare(`SELECT owner_type, type, mime, size_bytes FROM attachments WHERE restaurant_id = ?`).all(acc.restaurantId) as any[];
    expect(atts.length).toBe(3);
    expect(atts.some((a) => a.owner_type === "menu_item" && a.type === "ai_dish_photo")).toBe(true);
  });

  it("generates upsell suggestions from real order pairs and enforces roles/validation", async () => {
    const db = freshDb();
    const acc = await signup(db);
    const naan = await createMenuItem(acc, { name: "Garlic Naan", pricePaise: 7000 });
    const dal = await createMenuItem(acc, { name: "Dal Fry", pricePaise: 21000 });
    for (let i = 0; i < 2; i++) {
      await acc.wait("POST", "/orders", { channel: "takeaway", lines: [{ itemId: naan.id, qty: 1 }, { itemId: dal.id, qty: 1 }] });
    }
    const sug = await acc.wait("POST", "/ai/suggestions", {});
    expect(sug.status).toBe(200);
    expect(sug.data.requiresApproval).toBe(true);
    expect(sug.data.facts.upsellPairs.some((p: any) => p.itemA === "Dal Fry" && p.itemB === "Garlic Naan" && p.count === 2)).toBe(true);
    expect(sug.data.suggestions.some((s: any) => s.type === "upsell")).toBe(true);

    const waiter = asStaff(db, (await addStaff(db, acc, { name: "Waiter", role: "waiter" })).token);
    const denied = await waiter.wait("POST", "/ai/suggestions", {});
    expect(denied.status).toBe(403);
    const bad = await acc.wait("POST", "/ai/assist", { query: "" });
    expect(bad.status).toBe(400);
    const noToken = await acc.wait("POST", "/ai/voice-bill", { transcript: "x" });
    expect(noToken.status).toBe(400);
  });
});
