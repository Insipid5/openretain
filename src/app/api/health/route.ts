import { NextResponse } from "next/server";
import { getDb } from "@/db";

export const dynamic = "force-dynamic";

/** Liveness + database check for Docker, hosts and uptime monitors. Returns no data. */
export async function GET() {
  try {
    const db = await getDb();
    await db.execute("select 1");
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
