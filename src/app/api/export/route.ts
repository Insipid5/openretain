import { NextResponse, type NextRequest } from "next/server";
import { isSignedIn } from "@/lib/auth";
import { feedbackData, parseRange, retentionOverview } from "@/lib/data";

export const dynamic = "force-dynamic";

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  // Quote everything and neutralise spreadsheet formulas (CSV injection) in customer-written text.
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

/** CSV export of cancel-flow answers. API routes do not get the layout's redirect: check the session here and answer 401. */
export async function GET(req: NextRequest) {
  if (!(await isSignedIn())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const range = parseRange(req.nextUrl.searchParams.get("range") ?? undefined);
  const [{ answers }] = await Promise.all([feedbackData(range, "", ""), retentionOverview(range)]);
  const csv = [
    "started_at,customer,answer,feedback,themes,offer,outcome,mrr,currency",
    ...answers.map((r) =>
      [r.startedAt.toISOString(), r.customerName, r.reasonLabel, r.feedback, r.themes.join(" "), r.offerKind, r.outcome ?? "", (r.mrrCents / 100).toFixed(2), r.currency].map(cell).join(","),
    ),
  ].join("\n");
  return new NextResponse(csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename=openretain-feedback-${range}d.csv`, "cache-control": "no-store" },
  });
}
