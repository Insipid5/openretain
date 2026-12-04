import { NextResponse, type NextRequest } from "next/server";
import { isSignedIn } from "@/lib/auth";
import { feedbackData, listCustomers, recoveryData, retentionOverview } from "@/lib/data";
import { resolveRange } from "@/lib/range";

export const dynamic = "force-dynamic";

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  // Quote everything and neutralise spreadsheet formulas (CSV injection) in customer-written text.
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};
const csvOf = (head: string, rows: unknown[][]) => [head, ...rows.map((r) => r.map(cell).join(","))].join("\n");
const major = (cents: number) => (cents / 100).toFixed(2);

/**
 * CSV export of a page's table: ?kind=feedback (default: cancel-flow answers), daily (Overview chart),
 * payments (failed payments) or customers; the range is ?range= or ?from=&to=, like the pages.
 * API routes do not get the layout's redirect: check the session here and answer 401.
 */
export async function GET(req: NextRequest) {
  if (!(await isSignedIn())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sp = req.nextUrl.searchParams;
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
