import { asc, eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { instance, items, workspaces } from "@/db/schema";

/**
 * Demo-data-first: the app must look real with zero API keys (`npm run demo`), because every screenshot,
 * GIF and launch post is made from this data. Deterministic (seeded PRNG) so screenshots are stable.
 * Two currencies on purpose: multi-currency paths are exercised from day 1.
 * If your demo data is relative to TODAY, re-seed when the newest row is older than a day
 * (OpenMargin round-3 P0-2: a long-running public demo showed zeros after 30 days).
 */
export const DEMO_ITEMS = 24;

function prng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export function demoRows(workspaceId: number, n = DEMO_ITEMS) {
  const rnd = prng(42);
  const cats = ["subscriptions", "services", "hardware", "marketing"];
  const names = ["Starter plan", "Team plan", "Consulting", "Support", "Laptop", "Monitor", "Search ads", "Newsletter"];
  return Array.from({ length: n }, (_, i) => ({
    workspaceId,
    name: `${names[i % names.length]} ${Math.floor(i / names.length) + 1}`,
    category: cats[i % cats.length]!,
    amount: Math.round((50 + rnd() * 950) * 100) / 100,
    currency: i % 5 === 4 ? "EUR" : "USD",
    createdAt: new Date(Date.UTC(2026, 0, 1 + i * 3)),
  }));
}

export async function ensureDemoData(db: Db) {
  let [ws] = await db.select({ id: workspaces.id }).from(workspaces).orderBy(asc(workspaces.id)).limit(1);
  if (!ws) [ws] = await db.insert(workspaces).values({ name: "Demo workspace", currency: "USD" }).returning({ id: workspaces.id });
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(items).where(eq(items.workspaceId, ws!.id));
  if ((row?.n ?? 0) > 0) return;
  await db.insert(items).values(demoRows(ws!.id));
  await db
    .insert(instance)
    .values({ id: 1, reportingCurrency: "USD", fxBase: "USD", fxRates: { EUR: 1.08 }, fxSource: "manual", fxDate: "2026-01-01" })
    .onConflictDoNothing();
}
