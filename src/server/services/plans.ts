import type { DB } from "@/lib/db";
import { seedPlans } from "./restaurant";

export type PublicPlan = {
  code: string;
  name: string;
  pricePaise: number;
  features: string[];
};

export function listPublicPlans(db: DB): PublicPlan[] {
  const { count } = db.prepare(`SELECT COUNT(*) AS count FROM plans`).get() as { count: number };
  if (count === 0) seedPlans(db);
  const rows = db
    .prepare(`SELECT code, name, price_paise, features_json FROM plans WHERE active = 1 ORDER BY price_paise ASC, code ASC`)
    .all() as { code: string; name: string; price_paise: number; features_json: string }[];
  return rows.map((row) => {
    let features: string[] = [];
    try {
      const parsed: unknown = JSON.parse(row.features_json);
      if (Array.isArray(parsed)) features = parsed.filter((f): f is string => typeof f === "string");
    } catch {
      features = [];
    }
    return { code: row.code, name: row.name, pricePaise: row.price_paise, features };
  });
}
