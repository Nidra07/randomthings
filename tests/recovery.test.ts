import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createDb } from "@/lib/db";
import { api, signup } from "./helpers";

test("online SQLite backup restores tenant data and integrity", async () => {
  const dir = mkdtempSync(join(tmpdir(), "restro-recovery-"));
  const db = createDb(join(dir, "original.db"));
  try {
    const owner = await signup(db);
    const target = join(dir, "backup.db");
    await db.backup(target);
    const restored = createDb(target);
    try {
      expect(restored.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(restored.prepare("SELECT id FROM restaurants WHERE id = ?").get(owner.restaurantId)).toEqual({ id: owner.restaurantId });
      expect((await api(restored, "GET", "/auth/me", { token: owner.token })).status).toBe(200);
    } finally { restored.close(); }
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
