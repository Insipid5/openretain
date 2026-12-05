import { NextResponse, type NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { isSignedIn, requireAdmin } from "@/lib/auth";
import { csvOf } from "@/lib/csv";
import { reconcileWorkspace } from "@/lib/reconcile-report";
import { RECON_HEADER, reconCells } from "@/lib/retention/reconcile";
import { stripeFor } from "@/lib/retention/service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Billing reconciliation CSV (docs/reconciliation.md): OpenRetain's customers, recent cancel-flow decisions and open
 * failed payments against Stripe now. Admins only; reads Stripe, writes nothing. ?limit= customers (default 100).
 */
export async function GET(req: NextRequest) {
  if (!(await isSignedIn())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let viewer;
  try {
    viewer = await requireAdmin();
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Unauthorized" }, { status: 403 });
  }
  const stripe = await stripeFor(viewer.workspaceId, "read");
  if (!stripe || stripe.mode === "demo") return NextResponse.json({ error: "Connect a Stripe key first (Connections): there is nothing to compare with." }, { status: 409 });
  const limit = Number(req.nextUrl.searchParams.get("limit") ?? "") || undefined;
  const report = await reconcileWorkspace(viewer.workspaceId, stripe, { limit });
  await audit(viewer, "billing.reconciled", `${report.checked} customers, ${report.rows.filter((r) => r.result !== "match").length} rows to look at`);
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(csvOf(RECON_HEADER, report.rows.map(reconCells)), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename=openretain-reconciliation-${day}.csv`,
      "cache-control": "no-store",
    },
  });
}
