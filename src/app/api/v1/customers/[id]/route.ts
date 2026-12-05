import type { NextRequest } from "next/server";
import { json, withApiAuth } from "@/lib/api/route";
import { customerReport } from "@/lib/api/service";

export const dynamic = "force-dynamic";

/** One customer by id or Stripe id (cus_…): profile, churn-risk score, cancel attempts, failed payments, timeline. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withApiAuth(req, async () => json(await customerReport(id)), "customers:read");
}
