import type { NextRequest } from "next/server";
import { ApiInputError, json, withApiAuth } from "@/lib/api/route";
import { postSignals } from "@/lib/api/service";

export const dynamic = "force-dynamic";

/**
 * Usage and health signals for one customer (by id or Stripe id): last_active_at, usage_trend, health_score. Optional
 * inputs of the at-risk score. Needs a token with the signals:write scope. See docs/api.md.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withApiAuth(
    req,
    async () => {
      if ((Number(req.headers.get("content-length")) || 0) > 4096) throw new ApiInputError("The body is larger than 4 KB.");
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        throw new ApiInputError("Send a JSON body, e.g. { \"last_active_at\": \"2026-12-01T10:00:00Z\", \"usage_trend\": -0.4, \"health_score\": 35 }.");
      }
      return json(await postSignals(id, body));
    },
    "signals:write",
  );
}
