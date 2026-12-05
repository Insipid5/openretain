import type { NextRequest } from "next/server";
import { json, withApiAuth } from "@/lib/api/route";
import { workspaceReport } from "@/lib/api/service";

export const dynamic = "force-dynamic";

/** The token's workspace and reporting currency. Read-only, bearer token. See docs/api.md. */
export async function GET(req: NextRequest) {
  return withApiAuth(req, async () => json(await workspaceReport()));
}
