import { NextResponse, type NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { isSignedIn, requireAdmin } from "@/lib/auth";
import { workspaceExport } from "@/lib/export";
import { csvOf } from "@/lib/csv";
import { feedbackData, listCustomers, recoveryData, retentionOverview } from "@/lib/data";
import { resolveRange } from "@/lib/range";

export const dynamic = "force-dynamic";

const major = (cents: number) => (cents / 100).toFixed(2);

/**
 * CSV export of a page's table: ?kind=feedback (default: cancel-flow answers), daily (Overview chart),
 * payments (failed payments) or customers; the range is ?range= or ?from=&to=, like the pages.
 * ?kind=workspace: everything the workspace holds as one JSON file, without secrets (owners and admins; docs/uninstall.md).
 * API routes do not get the layout's redirect: check the session here and answer 401.
 */
export async function GET(req: NextRequest) {
  if (!(await isSignedIn())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sp = req.nextUrl.searchParams;
  if (sp.get("kind") === "workspace") {
    let viewer;
    try {
      viewer = await requireAdmin();
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : "Unauthorized" }, { status: 403 });
    }
    const data = await workspaceExport(viewer.workspaceId);
    await audit(viewer, "workspace.exported", `${data.customers.length} customers, ${data.cancelSessions.length} cancel sessions`);
    return new NextResponse(JSON.stringify(data, null, 1), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename=openretain-workspace-${viewer.workspaceId}-${data.exportedAt.slice(0, 10)}.json`,
        "cache-control": "no-store",
      },
    });
  }
  const range = resolveRange({ range: sp.get("range"), from: sp.get("from"), to: sp.get("to") });
  const kind = sp.get("kind") ?? "feedback";
  let csv: string;
  if (kind === "daily") {
    const { daily } = await retentionOverview(range);
    csv = csvOf(
      "day,saved,canceled,recovered_payments",
      daily.map((d) => [d.day, d.saved, d.canceled, d.recovered]),
    );
  } else if (kind === "payments") {
    const { rows } = await recoveryData(range);
    csv = csvOf(
      "failed_at,customer,email,reason,emails_sent,status,resolved_at,amount,currency",
      rows.map(({ fp, name, email }) => [fp.failedAt.toISOString(), name, email, fp.failureReason, fp.emailsSent, fp.status, fp.resolvedAt?.toISOString() ?? "", major(fp.amountCents), fp.currency]),
    );
  } else if (kind === "customers") {
    const { rows } = await listCustomers(String(sp.get("q") ?? "").slice(0, 80), String(sp.get("status") ?? ""), 1, 50_000);
    csv = csvOf(
      "stripe_id,name,email,plan,interval,status,mrr,currency,cancel_flows,last_activity",
      rows.map(({ c, lastAt, flows }) => [c.stripeId, c.name, c.email, c.plan, c.interval, c.status, major(c.mrrCents), c.currency, flows, lastAt?.toISOString() ?? ""]),
    );
  } else {
    const [{ answers }] = await Promise.all([feedbackData(range, "", ""), retentionOverview(range)]);
    csv = csvOf(
      "started_at,customer,answer,feedback,themes,offer,outcome,mrr,currency",
      answers.map((r) => [r.startedAt.toISOString(), r.customerName, r.reasonLabel, r.feedback, r.themes.join(" "), r.offerKind, r.outcome ?? "", major(r.mrrCents), r.currency]),
    );
  }
  const name = { daily: "overview", payments: "failed-payments", customers: "customers" }[kind] ?? "feedback";
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename=openretain-${name}-${range.fromDay}-to-${range.toDay}.csv`,
      "cache-control": "no-store",
    },
  });
}
