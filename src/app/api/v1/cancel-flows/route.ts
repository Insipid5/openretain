import type { NextRequest } from "next/server";
import { json, withApiAuth } from "@/lib/api/route";
import { cancelSessionsReport } from "@/lib/api/service";

export const dynamic = "force-dynamic";

/** Every visit to a cancel flow in a range: answer, offer, outcome. Read-only, bearer token. See docs/api.md. */
export async function GET(req: NextRequest) {
  return withApiAuth(req, async () => json(await cancelSessionsReport(Object.fromEntries(req.nextUrl.searchParams))), "customers:read");
}
