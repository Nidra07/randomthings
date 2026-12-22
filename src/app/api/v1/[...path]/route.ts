import type { NextRequest } from "next/server";
import { handleApi } from "@/server/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function dispatch(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const apiPath = "/" + (path || []).join("/");
  return handleApi(req as unknown as Request, apiPath);
}

export const GET = dispatch;
export const POST = dispatch;
export const PUT = dispatch;
export const PATCH = dispatch;
export const DELETE = dispatch;
export const HEAD = dispatch;
