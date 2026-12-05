import type { NextRequest } from "next/server";
import { json, withApiAuth } from "@/lib/api/route";
import { customersReport } from "@/lib/api/service";

export const dynamic = "force-dynamic";

/** Customers, most recently changed first. Read-only, bearer token. See docs/api.md. */
export async function GET(req: NextRequest) {
  return withApiAuth(req, async () => json(await customersReport(Object.fromEntries(req.nextUrl.searchParams))), "customers:read");
}
