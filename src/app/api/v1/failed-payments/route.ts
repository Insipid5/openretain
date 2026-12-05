import type { NextRequest } from "next/server";
import { json, withApiAuth } from "@/lib/api/route";
import { failedPaymentsReport } from "@/lib/api/service";

export const dynamic = "force-dynamic";

/** Failed payments in a range and their recovery. Read-only, bearer token. See docs/api.md. */
export async function GET(req: NextRequest) {
  return withApiAuth(req, async () => json(await failedPaymentsReport(Object.fromEntries(req.nextUrl.searchParams))), "customers:read");
}
