import { z } from "zod";
import type { Route } from "../router";
import { authorize } from "../guards";
import { runAiAssist, runAiDishPhoto, runAiSuggestions, runAiVoiceBill } from "../services/ai";

export const aiRoutes: Route[] = [
  {
    method: "POST",
    path: "/ai/assist",
    handler: async (c) => {
      const t = authorize(c, "orders.create");
      const body = z.object({ query: z.string().trim().min(1).max(500) }).parse(c.body);
      return runAiAssist(c.db, t, body);
    },
  },
  {
    method: "POST",
    path: "/ai/voice-bill",
    handler: async (c) => {
      const t = authorize(c, "orders.create");
      const body = z
        .object({
          transcript: z.string().trim().min(2).max(2000),
          language: z.enum(["auto", "en", "hi", "hinglish"]).optional().default("auto"),
        })
        .parse(c.body);
      return runAiVoiceBill(c.db, t, body);
    },
  },
  {
    method: "POST",
    path: "/ai/photos",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const body = z
        .object({
          itemId: z.string().min(1),
          prompt: z.string().max(500).optional(),
        })
        .parse(c.body);
      return runAiDishPhoto(c.db, t, body);
    },
  },
  {
    method: "POST",
    path: "/ai/suggestions",
    handler: async (c) => {
      const t = authorize(c, "menu.manage");
      const body = z
        .object({ type: z.enum(["all", "dead_stock", "upsell"]).optional().default("all") })
        .parse(c.body ?? {});
      return runAiSuggestions(c.db, t, body);
    },
  },
];
