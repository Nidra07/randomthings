export type AiMenuItem = {
  id: string;
  name: string;
  description: string;
  price_paise: number;
  kind: string;
  category_id: string | null;
  category_name?: string;
};

export type AssistInput = {
  query: string;
  menu: AiMenuItem[];
  categories: { id: string; name: string }[];
};

export type AssistResult = {
  reply: string;
  suggestions: AiMenuItem[];
  allergenNotice: string | null;
};

export type DishPhotoInput = {
  itemName: string;
  description: string;
  prompt?: string;
};

export type DishPhotoResult = {
  body: Buffer;
  mime: string;
  extension: string;
  illustrative: boolean;
  provider: string;
};

export type SuggestionFacts = {
  nearExpiry: { ingredientName: string; qty: number; unit: string; expiryDate: string | null }[];
  slowMoving: { ingredientName: string; qty: number; unit: string }[];
  upsellPairs: { itemA: string; itemB: string; count: number }[];
};

export type SuggestionItem = {
  type: "dead_stock" | "upsell";
  title: string;
  detail: string;
  action: "create_combo" | "add_upsell_prompt";
  requiresApproval: true;
};

export type MenuScanInput = { fileName: string; mime: string; dataBase64: string };
export type MenuScanResult = {
  configured: true;
  items: { name: string; pricePaise: number; category?: string }[];
  provider: string;
};
export type PurchaseScanInput = { fileName: string; mime: string; dataBase64: string };
export type PurchaseScanResult = {
  configured: true;
  vendorName?: string;
  invoiceNumber?: string;
  date?: string;
  lines: { name: string; qty: number; unit: string; ratePaise: number; expiryDate?: string }[];
  provider: string;
};

export interface AiProvider {
  name: string;
  assist(input: AssistInput): Promise<AssistResult>;
  generateDishPhoto(input: DishPhotoInput): Promise<DishPhotoResult>;
  suggestions(facts: SuggestionFacts): Promise<SuggestionItem[]>;
  scanMenu(input: MenuScanInput): Promise<MenuScanResult | null>;
  scanPurchase(input: PurchaseScanInput): Promise<PurchaseScanResult | null>;
}

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP_WORDS = new Set(["a", "an", "the", "with", "and", "please", "mujhe", "chahiye", "want", "some"]);

function scoreMenuItem(query: string, itemName: string): number {
  const q = normalizeText(query);
  const n = normalizeText(itemName);
  if (!q || !n) return 0;
  if (q === n) return 1;
  if (q.includes(n)) return 0.95;
  const qTokens = q.split(" ").filter((t) => t && !STOP_WORDS.has(t));
  const nTokens = n.split(" ").filter((t) => t && !STOP_WORDS.has(t));
  if (!qTokens.length || !nTokens.length) return 0;
  let overlap = 0;
  for (const nt of nTokens) {
    if (qTokens.some((qt) => qt === nt || (qt.length >= 4 && nt.length >= 4 && (qt.startsWith(nt) || nt.startsWith(qt))))) overlap += 1;
  }
  return overlap / Math.max(qTokens.length, nTokens.length);
}

export function rankMenuMatches(query: string, menu: AiMenuItem[]): { item: AiMenuItem; confidence: number }[] {
  return menu
    .map((item) => {
      const haystack = `${item.name} ${item.description} ${item.kind} ${item.category_name ?? ""}`;
      const nameScore = scoreMenuItem(query, item.name);
      const hayScore = scoreMenuItem(query, haystack);
      return { item, confidence: Math.max(nameScore, hayScore) };
    })
    .filter((x) => x.confidence > 0)
    .sort((a, b) => b.confidence - a.confidence);
}

export class LocalAiProvider implements AiProvider {
  name = "local-rule-based";

  async assist(input: AssistInput): Promise<AssistResult> {
    const q = normalizeText(input.query);
    const allergenQuery = /(allerg|nut|peanut|gluten|dairy|milk|lactose|soy|egg)/i.test(input.query);
    const wantsVeg = /\b(veg|vegetarian|shakahari)\b/i.test(input.query);
    const wantsSpicy = /\b(spicy|hot|teekha|mirch)\b/i.test(input.query);
    const words = q.split(" ").filter((w) => w.length > 2 && !STOP_WORDS.has(w));
    const scored = input.menu
      .map((item) => {
        const hay = normalizeText(`${item.name} ${item.description} ${item.kind} ${item.category_name ?? ""}`);
        let score = 0;
        if (hay.includes(q)) score += 5;
        for (const w of words) if (hay.includes(w)) score += 2;
        if (wantsVeg && item.kind === "veg") score += 1;
        if (wantsSpicy && /spicy|chilli|chili|masala|pepper|tandoor|mirch/i.test(hay)) score += 2;
        return { item, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map((x) => x.item);
    const suggestions = allergenQuery ? [] : scored;
    let reply =
      scored.length > 0
        ? `From the live menu, ${scored.length} dish${scored.length === 1 ? "" : "es"} match your request.`
        : "I could not find a matching dish on the live menu.";
    if (allergenQuery) {
      const matches = input.menu
        .filter((i) => /nut|peanut|gluten|dairy|milk|paneer|cheese|egg|soy/i.test(`${i.name} ${i.description}`))
        .slice(0, 5);
      reply = matches.length
        ? `Stored menu text mentions possible allergens in: ${matches.map((m) => m.name).join(", ")}. Confirm with staff before ordering.`
        : "The stored menu does not list this allergen. Confirm with staff before ordering.";
    }
    return {
      reply,
      suggestions,
      allergenNotice: allergenQuery ? "Allergen information comes only from stored menu text. Confirm with staff." : null,
    };
  }

  async generateDishPhoto(input: DishPhotoInput): Promise<DishPhotoResult> {
    const safe = input.itemName.replace(/[<>&"']/g, "").slice(0, 60);
    const desc = input.description.replace(/[<>&"']/g, "").slice(0, 110);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="768" viewBox="0 0 1024 768">
<defs><radialGradient id="g" cx="50%" cy="45%" r="65%"><stop offset="0%" stop-color="#f6d365"/><stop offset="100%" stop-color="#a65b2b"/></radialGradient></defs>
<rect width="1024" height="768" fill="url(#g)"/>
<circle cx="512" cy="390" r="235" fill="#fff8e7" opacity="0.92"/>
<circle cx="512" cy="390" r="170" fill="#e8a23a"/>
<text x="512" y="390" text-anchor="middle" font-family="sans-serif" font-size="42" font-weight="700" fill="#4a2410">${safe}</text>
<text x="512" y="660" text-anchor="middle" font-family="sans-serif" font-size="24" fill="#fff">${desc}</text>
<text x="512" y="720" text-anchor="middle" font-family="sans-serif" font-size="20" fill="#fff" opacity="0.85">Illustrative image - actual dish may vary</text>
</svg>`;
    return { body: Buffer.from(svg, "utf8"), mime: "image/svg+xml", extension: "svg", illustrative: true, provider: this.name };
  }

  async suggestions(facts: SuggestionFacts): Promise<SuggestionItem[]> {
    const out: SuggestionItem[] = [];
    for (const batch of facts.nearExpiry) {
      out.push({
        type: "dead_stock",
        title: `Use ${batch.ingredientName} before expiry`,
        detail: `${batch.qty} ${batch.unit} expires${batch.expiryDate ? ` on ${batch.expiryDate}` : " soon"}. Create a draft combo or special to clear stock.`,
        action: "create_combo",
        requiresApproval: true,
      });
    }
    for (const slow of facts.slowMoving.slice(0, 5)) {
      out.push({
        type: "dead_stock",
        title: `Slow-moving stock: ${slow.ingredientName}`,
        detail: `${slow.qty} ${slow.unit} has had little or no usage recently. Consider a limited-time dish or combo.`,
        action: "create_combo",
        requiresApproval: true,
      });
    }
    for (const pair of facts.upsellPairs.slice(0, 5)) {
      out.push({
        type: "upsell",
        title: `Suggest ${pair.itemB} with ${pair.itemA}`,
        detail: `Bought together ${pair.count} times. Add an upsell prompt for staff or the QR menu.`,
        action: "add_upsell_prompt",
        requiresApproval: true,
      });
    }
    return out;
  }

  async scanMenu(_input: MenuScanInput): Promise<MenuScanResult | null> {
    return null;
  }

  async scanPurchase(_input: PurchaseScanInput): Promise<PurchaseScanResult | null> {
    return null;
  }
}

const localProvider = new LocalAiProvider();
let providerOverride: AiProvider | null = null;

export function setAiProvider(provider: AiProvider | null): void {
  providerOverride = provider;
}

export function getAiProvider(): AiProvider {
  return providerOverride ?? localProvider;
}
