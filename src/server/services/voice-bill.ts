import type { DB } from "@/lib/db";
import { normalizeText, rankMenuMatches, type AiMenuItem } from "./ai-provider";

const NUMBER_WORDS: Record<string, number> = {
  ek: 1,
  one: 1,
  do: 2,
  two: 2,
  teen: 3,
  three: 3,
  char: 4,
  chaar: 4,
  four: 4,
  paanch: 5,
  panch: 5,
  five: 5,
  chhe: 6,
  che: 6,
  six: 6,
  saat: 7,
  seven: 7,
  aath: 8,
  eight: 8,
  nau: 9,
  nine: 9,
  das: 10,
  ten: 10,
};

const NOTE_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /\b(kam spicy|less spicy|mild|kam teekha|kam mirch)\b/i, label: "less spicy" },
  { re: /\b(extra spicy|very spicy|teekha|more spicy)\b/i, label: "extra spicy" },
  { re: /\b(no onion|without onion|no pyaz|bina pyaz)\b/i, label: "no onion" },
  { re: /\b(no garlic|without garlic|no lehsun)\b/i, label: "no garlic" },
  { re: /\b(extra cheese)\b/i, label: "extra cheese" },
  { re: /\b(less oil|kam oil)\b/i, label: "less oil" },
  { re: /\b(no sugar|without sugar|less sugar)\b/i, label: "less sugar" },
  { re: /\b(jain|no root vegetables)\b/i, label: "jain" },
];

export type VoiceBillLine = {
  itemId: string;
  name: string;
  qty: number;
  notes: string | null;
  confidence: number;
  rawText: string;
};

export type VoiceBillUnmatched = {
  rawText: string;
  qty: number;
  notes: string | null;
  reason: "unknown_dish" | "ambiguous_dish";
  candidates: { itemId: string; name: string; confidence: number }[];
};

export function extractNotes(text: string): { clean: string; notes: string[] } {
  let clean = text;
  const notes: string[] = [];
  for (const n of NOTE_PATTERNS) {
    if (n.re.test(clean)) {
      if (!notes.includes(n.label)) notes.push(n.label);
      clean = clean.replace(n.re, " ");
    }
  }
  return { clean: clean.replace(/\s+/g, " ").trim(), notes };
}

function parseQuantity(text: string): { qty: number; rest: string } {
  const trimmed = text.trim();
  const digitStart = trimmed.match(/^(\d{1,3})\s*(?:x|nos?\.?)?\s+(.+)$/i);
  if (digitStart) return { qty: Math.max(1, Math.min(99, Number(digitStart[1]))), rest: digitStart[2].trim() };
  const wordStart = trimmed.match(/^([a-z]+)\s+(.+)$/i);
  if (wordStart && NUMBER_WORDS[wordStart[1].toLowerCase()]) {
    return { qty: NUMBER_WORDS[wordStart[1].toLowerCase()], rest: wordStart[2].trim() };
  }
  const digitEnd = trimmed.match(/^(.+?)\s+(\d{1,3})\s*(?:x)?$/i);
  if (digitEnd) return { qty: Math.max(1, Math.min(99, Number(digitEnd[2]))), rest: digitEnd[1].trim() };
  return { qty: 1, rest: trimmed };
}

export function loadOutletMenu(db: DB, restaurantId: string): AiMenuItem[] {
  return db
    .prepare(
      `SELECT m.id, m.name, m.description, m.price_paise, m.kind, m.category_id, c.name AS category_name
       FROM menu_items m LEFT JOIN categories c ON c.id = m.category_id
       WHERE m.restaurant_id = ? AND m.deleted_at IS NULL AND m.available = 1
       ORDER BY m.name`
    )
    .all(restaurantId) as AiMenuItem[];
}

export function parseVoiceBillTranscript(db: DB, restaurantId: string, transcript: string) {
  const menu = loadOutletMenu(db, restaurantId);
  const segments = transcript
    .split(/[,\n;]+|\s+(?:and|aur|or)\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
  const lines: VoiceBillLine[] = [];
  const unmatched: VoiceBillUnmatched[] = [];

  for (const rawSegment of segments) {
    const { clean, notes } = extractNotes(rawSegment);
    const noteText = notes.length ? notes.join(", ") : null;
    if (!clean) {
      if (noteText) {
        if (lines.length) {
          const prev = lines[lines.length - 1];
          prev.notes = prev.notes ? `${prev.notes}, ${noteText}` : noteText;
        } else if (unmatched.length) {
          const prev = unmatched[unmatched.length - 1];
          prev.notes = prev.notes ? `${prev.notes}, ${noteText}` : noteText;
        }
      }
      continue;
    }
    const { qty, rest } = parseQuantity(clean);
    const query = normalizeText(rest);
    if (!query) continue;
    const ranked = rankMenuMatches(rest, menu);
    const top = ranked[0];
    const second = ranked[1];
    const ambiguous =
      top && second && top.confidence < 0.9 && Math.abs(top.confidence - second.confidence) < 0.08;
    if (top && top.confidence >= 0.55 && !ambiguous) {
      lines.push({
        itemId: top.item.id,
        name: top.item.name,
        qty,
        notes: noteText,
        confidence: Number(top.confidence.toFixed(2)),
        rawText: rawSegment,
      });
    } else {
      unmatched.push({
        rawText: rest,
        qty,
        notes: noteText,
        reason: ambiguous ? "ambiguous_dish" : "unknown_dish",
        candidates: ranked.slice(0, 3).map((r) => ({ itemId: r.item.id, name: r.item.name, confidence: Number(r.confidence.toFixed(2)) })),
      });
    }
  }

  const confidence = lines.length
    ? Number((lines.reduce((sum, l) => sum + l.confidence, 0) / lines.length).toFixed(2))
    : 0;
  return {
    transcript,
    draft: true as const,
    requiresConfirmation: true as const,
    submitted: false as const,
    lines,
    unmatched,
    confidence,
    menuSize: menu.length,
  };
}
