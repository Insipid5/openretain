import "server-only";
import path from "node:path";
import { mkdirSync } from "node:fs";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { env } from "@/lib/env";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const migrationsFolder = path.join(process.cwd(), "drizzle");

/** Postgres when DATABASE_URL is set, else the embedded PGlite in DATA_DIR: zero setup for self-hosters. */
async function connect(): Promise<Db> {
  if (env.databaseUrl) {
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const db = drizzle(postgres(env.databaseUrl, { max: 10, onnotice: () => {} }), { schema });
    await migrate(db, { migrationsFolder });
    return db as unknown as Db;
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const dir = path.join(env.dataDir, env.demo ? "demo-db" : "db");
  mkdirSync(dir, { recursive: true });
  const db = drizzle(new PGlite(dir), { schema });
  await migrate(db, { migrationsFolder });
  return db as unknown as Db;
}

const g = globalThis as unknown as { __dbPromise?: Promise<Db> };

/**
 * The database, migrated, with demo data seeded in demo mode (or SEED_DEMO=true for e2e auth tests).
 * A failed first connection is NOT cached (OpenMargin: Postgres not up yet on Railway = every request
 * failed until a restart). src/instrumentation-node.ts calls this at startup so the first visitor
 * does not wait for migrations and demo data.
 */
export function getDb(): Promise<Db> {
  g.__dbPromise ??= connect()
    .then(async (db) => {
      if (env.demo || process.env.SEED_DEMO === "true") {
        const { ensureDemoData } = await import("@/lib/demo/seed");
        await ensureDemoData(db);
      }
      return db;
    })
    .catch((err) => {
      g.__dbPromise = undefined;
      throw err;
    });
  return g.__dbPromise;
}

export { schema };
