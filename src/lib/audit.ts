import "server-only";
import { getDb } from "@/db";
import { auditLog } from "@/db/schema";
import type { Viewer } from "@/lib/auth";

/** Records who did what. Never pass a secret in `detail`. Failures to log never break the action. */
export async function audit(viewer: Pick<Viewer, "user" | "workspaceId"> | null, action: string, detail?: string, actor?: string) {
  try {
    const db = await getDb();
    await db.insert(auditLog).values({
      userId: viewer?.user?.id ?? null,
      actor: actor ?? viewer?.user?.email ?? "local",
      workspaceId: viewer?.workspaceId ?? null,
      action,
      detail: detail?.slice(0, 300) ?? null,
    });
  } catch (err) {
    console.error("[audit]", err instanceof Error ? err.message : err);
  }
}
