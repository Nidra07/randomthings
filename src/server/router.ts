import { ApiError } from "@/lib/errors";
import type { DB } from "@/lib/db";
import type { AuthContext } from "@/lib/auth";

export type RouteContext = {
  db: DB;
  req: Request;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  rawBody: ArrayBuffer | null;
  url: URL;
  auth: AuthContext | null;
};

export type Handler = (ctx: RouteContext) => Promise<Response | unknown> | Response | unknown;

export type Route = {
  method: string;
  path: string;
  handler: Handler;
  /** skip JSON body parsing (uploads, raw webhooks) */
  raw?: boolean;
  /** public routes: no session cookie handling required */
  auth?: "required" | "optional" | "public";
};

type Compiled = {
  route: Route;
  regex: RegExp;
  keys: string[];
};

function compile(path: string): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];
  const pattern = path
    .split("/")
    .filter(Boolean)
    .map((seg) => {
      if (seg.startsWith(":")) {
        keys.push(seg.slice(1));
        return "([^/]+)";
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  return { regex: new RegExp(`^/${pattern}/?$`), keys };
}

export class Router {
  private routes: Compiled[] = [];

  add(route: Route): this {
    const { regex, keys } = compile(route.path);
    this.routes.push({ route, regex, keys });
    return this;
  }

  addAll(routes: Route[]): this {
    for (const r of routes) this.add(r);
    return this;
  }

  match(method: string, path: string): { route: Route; params: Record<string, string> } | null {
    const normalized = path.startsWith("/") ? path : `/${path}`;
    for (const c of this.routes) {
      if (c.route.method.toUpperCase() !== method.toUpperCase()) continue;
      const m = c.regex.exec(normalized);
      if (!m) continue;
      const params: Record<string, string> = {};
      c.keys.forEach((k, i) => {
        params[k] = decodeURIComponent(m[i + 1]);
      });
      return { route: c.route, params };
    }
    return null;
  }
}

export async function parseBody(req: Request): Promise<{ body: unknown; rawBody: ArrayBuffer | null }> {
  const ct = req.headers.get("content-type") || "";
  if (req.method === "GET" || req.method === "HEAD") return { body: null, rawBody: null };
  if (ct.includes("multipart/form-data") || ct.includes("application/octet-stream") || ct.includes("image/")) {
    const buf = await req.arrayBuffer();
    return { body: null, rawBody: buf };
  }
  const text = await req.text();
  if (!text) return { body: null, rawBody: null };
  if (ct.includes("application/json") || text.trim().startsWith("{") || text.trim().startsWith("[")) {
    try {
      return { body: JSON.parse(text), rawBody: null };
    } catch {
      throw new ApiError(400, "bad_request", "Invalid JSON body");
    }
  }
  if (ct.includes("application/x-www-form-urlencoded")) {
    return { body: Object.fromEntries(new URLSearchParams(text)), rawBody: null };
  }
  return { body: text, rawBody: null };
}
