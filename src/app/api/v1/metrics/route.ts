import type { NextRequest } from "next/server";
import { json, withApiAuth } from "@/lib/api/route";
import { metricsReport } from "@/lib/api/service";

export const dynamic = "force-dynamic";

/** Retention metrics for a range against the period before. Read-only, bearer token. See docs/api.md. */
export async function GET(req: NextRequest) {
  return withApiAuth(req, async () => json(await metricsReport(Object.fromEntries(req.nextUrl.searchParams))));
}
