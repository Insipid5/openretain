import type { NextRequest } from "next/server";
import { json, withApiAuth } from "@/lib/api/route";
import { whyReport } from "@/lib/api/service";

export const dynamic = "force-dynamic";

/** Why churn changed against the previous period. Read-only, bearer token. See docs/api.md. */
export async function GET(req: NextRequest) {
  return withApiAuth(req, async () => json(await whyReport(Object.fromEntries(req.nextUrl.searchParams))));
}
