import { NextResponse, type NextRequest } from "next/server";
import { brand } from "@/config/brand";
import { VERSION } from "@/config/version";
import { jsonError, withApiAuth } from "@/lib/api/route";
import { ERRORS, handleMcpBody } from "@/lib/mcp/protocol";
import { toolsFor } from "@/lib/mcp/tools";

export const dynamic = "force-dynamic";

const INFO = {
  name: brand.slug,
  version: VERSION,
  instructions:
    "Read-only retention data for one OpenRetain workspace: cancel flows, saves, cancellations, failed payments and at-risk customers. Money is in minor units (cents) with its currency; rates are fractions. Ranges are 7, 30, 90 or 365 days, or from/to dates (UTC). For questions about why churn moved, call explain_churn_change and use its numbers. For a customer, call get_customer with the id from list_customers or a Stripe id.",
};

/**
 * MCP over streamable HTTP (JSON responses, no server-sent stream). Every request needs `Authorization: Bearer <API token>`,
 * the same read-only token as /api/v1 (the public demo documents its own in docs/api.md).
 */
export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  // Browsers send Origin; only this app's own pages may call it from a browser (DNS-rebinding guard).
  if (origin && origin !== req.nextUrl.origin) return jsonError(403, "Cross-origin requests are not allowed.");
  return withApiAuth(req, async (token) => {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: ERRORS.parse, message: "Parse error" } }, { status: 400 });
    }
    // A metrics-only token sees the aggregate tools only.
    const out = await handleMcpBody(body, toolsFor(token.scopes), INFO);
    if (out === null) return new NextResponse(null, { status: 202 });
    return NextResponse.json(out, { headers: { "Cache-Control": "no-store" } });
  });
}

/** No server-initiated stream: clients fall back to plain POST requests. */
export async function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}

export async function DELETE() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}
