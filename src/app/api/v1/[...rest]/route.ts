import { jsonError } from "@/lib/api/route";

export const dynamic = "force-dynamic";

/** Unknown /api/v1 paths answer JSON, like every other API error. */
function notFound() {
  return jsonError(404, "No such endpoint. See docs/api.md for the list.");
}

export const GET = notFound;
export const POST = notFound;
