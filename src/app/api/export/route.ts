import { NextResponse } from "next/server";
import { isSignedIn } from "@/lib/auth";
import { listItems } from "@/lib/data";

export const dynamic = "force-dynamic";

/** CSV export. API routes do not get the layout's redirect: check the session here and answer 401. */
export async function GET() {
  if (!(await isSignedIn())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rows = await listItems();
  const csv = ["name,category,amount,currency", ...rows.map((r) => `"${r.name.replace(/"/g, '""')}",${r.category},${r.amount},${r.currency}`)].join("\n");
  return new NextResponse(csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": "attachment; filename=items.csv", "cache-control": "no-store" },
  });
}
