import type { NextRequest } from "next/server";
import { json, withApiAuth } from "@/lib/api/route";
import { atRiskReport } from "@/lib/api/service";

export const dynamic = "force-dynamic";

/** Customers most likely to churn next, with their reasons. Read-only, bearer token. See docs/api.md. */
export async function GET(req: NextRequest) {
  return withApiAuth(req, async () => json(await atRiskReport(Object.fromEntries(req.nextUrl.searchParams))), "customers:read");
}
