import type { DB } from "@/lib/db";

let lastCleanup = 0;

export function rateLimit(db: DB, key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const run = db.transaction((): boolean => {
    const row = db.prepare(`SELECT hits FROM rate_limits WHERE key = ?`).get(key) as { hits: string } | undefined;
    let hits: number[] = [];
    if (row) {
      try {
        const parsed = JSON.parse(row.hits) as unknown;
        if (Array.isArray(parsed)) hits = parsed.filter((t): t is number => typeof t === "number" && now - t < windowMs);
      } catch {
        hits = [];
      }
    }
    if (hits.length >= limit) {
      db.prepare(`UPDATE rate_limits SET hits = ?, updated_at = ? WHERE key = ?`).run(JSON.stringify(hits), now, key);
      return false;
    }
    hits.push(now);
    db.prepare(
      `INSERT INTO rate_limits (key, hits, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET hits = excluded.hits, updated_at = excluded.updated_at`
    ).run(key, JSON.stringify(hits), now);
    return true;
  });
  const allowed = run.immediate();
  if (now - lastCleanup > 60_000) {
    lastCleanup = now;
    try {
      db.prepare(`DELETE FROM rate_limits WHERE updated_at < ?`).run(now - 24 * 60 * 60_000);
    } catch {
      // cleanup is best effort
    }
  }
  return allowed;
}

export function clientIp(req: Request): string {
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const hops = fwd
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean);
    if (hops.length) return hops[hops.length - 1];
  }
  return "local";
}
