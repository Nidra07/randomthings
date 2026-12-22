import { ZodError } from "zod";
import { getDb, newId, nowIso, type DB } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { sha256 } from "@/lib/crypto";
import { authenticate, type AuthContext, type MembershipRow, type RestaurantRow } from "@/lib/auth";
import { Router, type RouteContext } from "./router";
import { buildRouter } from "./routes";

const router = buildRouter(new Router());

export function jsonResponse(data: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...(headers || {}) },
  });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) {
    return new Response(
      JSON.stringify({ error: { code: err.code, message: err.message, details: err.details ?? null } }),
      { status: err.status, headers: { "content-type": "application/json; charset=utf-8" } }
    );
  }
  if (err instanceof ZodError) {
    return new Response(
      JSON.stringify({
        error: {
          code: "validation_error",
          message: "Invalid input",
          details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
      }),
      { status: 400, headers: { "content-type": "application/json; charset=utf-8" } }
    );
  }
  if (err instanceof Error && /UNIQUE constraint failed/.test(err.message)) {
    return new Response(
      JSON.stringify({ error: { code: "conflict", message: "A record with these values already exists" } }),
      { status: 409, headers: { "content-type": "application/json; charset=utf-8" } }
    );
  }
  console.error("[api] unhandled error", err);
  return new Response(
    JSON.stringify({ error: { code: "internal_error", message: "Something went wrong" } }),
    { status: 500, headers: { "content-type": "application/json; charset=utf-8" } }
  );
}

export type AppContext = RouteContext;

export async function handleApi(req: Request, apiPath: string, dbOverride?: DB): Promise<Response> {
  const db = dbOverride ?? getDb();
  const url = new URL(req.url, "http://localhost");
  let path = apiPath || url.pathname.replace(/^\/api\/v1/, "");
  path = "/" + path.split("?")[0].replace(/^\/+/, "").replace(/^api\/v1\/?/, "");
  const method = req.method.toUpperCase();

  let matched = router.match(method, path);
  if (!matched && method === "HEAD") matched = router.match("GET", path);
  if (!matched) {
    return errorResponse(new ApiError(404, "not_found", `No route for ${method} ${path}`));
  }
  const { route, params } = matched;
  let idemRowId: string | null = null;

  try {
    let auth: AuthContext | null = null;
    const authMode = route.auth ?? "required";
    if (authMode !== "public") {
      auth = authenticate(db, req);
      if (authMode === "required" && !auth) {
        throw new ApiError(401, "unauthorized", "Sign in required");
      }
    }

    let body: unknown = null;
    let rawBody: ArrayBuffer | null = null;
    if (!route.raw && method !== "GET" && method !== "HEAD") {
      const ct = req.headers.get("content-type") || "";
      if (ct.includes("application/json")) {
        const text = await req.text();
        if (text) {
          try {
            body = JSON.parse(text);
          } catch {
            throw new ApiError(400, "bad_request", "Invalid JSON body");
          }
        }
      } else if (ct.includes("application/x-www-form-urlencoded")) {
        const text = await req.text();
        body = Object.fromEntries(new URLSearchParams(text));
      } else if (!ct && method !== "DELETE") {
        const text = await req.text();
        if (text) {
          try {
            body = JSON.parse(text);
          } catch {
            body = text;
          }
        }
      } else if (ct.includes("text/")) {
        body = await req.text();
      }
    } else if (route.raw) {
      rawBody = await req.arrayBuffer();
    }

    const idemKey = req.headers.get("idempotency-key");
    const useIdem =
      !!idemKey && auth?.restaurantId && ["POST", "PUT", "PATCH"].includes(method) && route.auth !== "public";
    const scopeKey = useIdem ? `${method}:${path}:${idemKey}` : "";
    const requestHash = useIdem
      ? sha256(rawBody ? Buffer.from(rawBody).toString("base64") : JSON.stringify(body ?? null))
      : "";
    if (useIdem) {
      const rowId = newId();
      const reserved = db
        .prepare(
          `INSERT OR IGNORE INTO idempotency_keys (id, restaurant_id, scope_key, endpoint, request_hash, status_code, response_json, created_at)
           VALUES (?, ?, ?, ?, ?, 0, '', ?)`
        )
        .run(rowId, auth!.restaurantId, scopeKey, `${method} ${path}`, requestHash, nowIso());
      if (reserved.changes === 1) {
        idemRowId = rowId;
      } else {
        const existing = db
          .prepare(`SELECT status_code, response_json, request_hash FROM idempotency_keys WHERE restaurant_id = ? AND scope_key = ?`)
          .get(auth!.restaurantId, scopeKey) as { status_code: number; response_json: string; request_hash: string | null } | undefined;
        if (!existing) throw new ApiError(409, "idempotency_conflict", "Retry the request");
        if (existing.status_code === 0) {
          return new Response(
            JSON.stringify({ error: { code: "request_in_progress", message: "A request with this idempotency key is still being processed", details: null } }),
            { status: 409, headers: { "content-type": "application/json; charset=utf-8", "retry-after": "1" } }
          );
        }
        if (existing.request_hash && existing.request_hash !== requestHash) {
          return new Response(
            JSON.stringify({ error: { code: "idempotency_key_reused", message: "Idempotency key was already used with a different request body", details: null } }),
            { status: 409, headers: { "content-type": "application/json; charset=utf-8" } }
          );
        }
        return new Response(existing.response_json, {
          status: existing.status_code,
          headers: { "content-type": "application/json; charset=utf-8", "x-idempotent-replay": "true" },
        });
      }
    }

    const ctx: AppContext = {
      db,
      req,
      params,
      query: url.searchParams,
      body,
      rawBody,
      url,
      auth,
    };

    const result = await route.handler(ctx);
    let response: Response;
    if (result instanceof Response) {
      response = result;
    } else if (result === undefined || result === null) {
      response = jsonResponse({ ok: true });
    } else {
      response = jsonResponse(result);
    }

    if (useIdem && idemRowId) {
      if (response.status < 500) {
        try {
          const text = await response.clone().text();
          db.prepare(`UPDATE idempotency_keys SET status_code = ?, response_json = ? WHERE id = ?`).run(response.status, text, idemRowId);
        } catch {
          db.prepare(`DELETE FROM idempotency_keys WHERE id = ?`).run(idemRowId);
        }
      } else {
        db.prepare(`DELETE FROM idempotency_keys WHERE id = ?`).run(idemRowId);
      }
    }
    return response;
  } catch (err) {
    if (idemRowId) {
      try {
        db.prepare(`DELETE FROM idempotency_keys WHERE id = ? AND status_code = 0`).run(idemRowId);
      } catch {
        // ignore cleanup failure
      }
    }
    return errorResponse(err);
  }
}

export function mustAuth(c: AppContext): AuthContext {
  if (!c.auth) throw new ApiError(401, "unauthorized", "Sign in required");
  return c.auth;
}

export function tenant(c: AppContext): {
  auth: AuthContext;
  restaurantId: string;
  outletId: string;
  restaurant: RestaurantRow;
  membership: MembershipRow;
  role: string;
  userId: string;
} {
  const auth = mustAuth(c);
  if (!auth.restaurantId || !auth.membership || !auth.restaurant) {
    throw new ApiError(403, "forbidden", "No restaurant membership");
  }
  if (!auth.outletId) throw new ApiError(400, "no_outlet", "Select an outlet first");
  return {
    auth,
    restaurantId: auth.restaurantId,
    outletId: auth.outletId,
    restaurant: auth.restaurant,
    membership: auth.membership,
    role: auth.membership.role,
    userId: auth.user.id,
  };
}

export function pagination(query: URLSearchParams, defaultLimit = 100, maxLimit = 500): { limit: number; offset: number } {
  const limit = Math.min(Math.max(1, Number(query.get("limit") || defaultLimit) || defaultLimit), maxLimit);
  const offset = Math.max(0, Number(query.get("offset") || 0) || 0);
  return { limit, offset };
}

export { router };
