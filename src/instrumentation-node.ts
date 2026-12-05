import { productionConfigErrors } from "@/lib/config-check";

/** Node-only part of src/instrumentation.ts. */
export function checkConfigOnStart() {
  const errors = productionConfigErrors();
  if (errors.length) {
    for (const e of errors) console.error(`[config] ${e}`);
    console.error("[config] Refusing to start. See docs/environment.md.");
    process.exit(1);
  }
  const demo = process.env.DEMO === "true" || process.env.DEMO === "1";
  if (process.env.NODE_ENV !== "production" && !demo && !process.env.ADMIN_PASSWORD) {
    console.warn(
      "[auth] No ADMIN_PASSWORD and no accounts: anyone who can reach this server can see your data. `npm run dev` listens on 127.0.0.1 only; set ADMIN_PASSWORD before exposing it.",
    );
  }
}

/**
 * Opens the database (migrations, demo data) at startup, not on the first visitor's request
 * (round-3 P1-9: the first page after every deploy waited 10-18 s). A failure is logged and retried
 * by the next request (src/db/index.ts does not cache a failed connection). Also the place to mark
 * jobs left "running" by a crash as interrupted.
 */
export async function warmUp() {
  if (process.env.NEXT_PHASE === "phase-production-build" || process.env.SKIP_DB_WARMUP === "true") return;
  try {
    const { getDb } = await import("@/db");
    await getDb();
    // No accounts and no ADMIN_PASSWORD / SETUP_TOKEN: print the one-time setup token for the owner (src/lib/bootstrap.ts).
    if (process.env.NODE_ENV === "production") await (await import("@/lib/bootstrap")).announceSetup();
  } catch (err) {
    console.error("[db] not ready at startup; the next request retries:", err instanceof Error ? err.message : err);
  }
}
