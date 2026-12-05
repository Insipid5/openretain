import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import * as schema from "@/db/schema";

/*
 * The embedded-database backup in docs/operations.md, step by step: stop the app, archive DATA_DIR/db with tar,
 * unpack it into a new DATA_DIR, start again. The restored database has the same rows and needs no migration.
 * (The Postgres recipe is checked by scripts/backup-restore-check.mjs, in CI.)
 */
const migrationsFolder = path.join(process.cwd(), "drizzle");

async function open(dir: string) {
  const pg = new PGlite(dir);
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder });
  return { pg, db };
}

describe("embedded database backup and restore", () => {
  it("a tar of DATA_DIR/db, unpacked into a new DATA_DIR, has every row and every migration", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "openretain-backup-"));
    const dataDir = path.join(root, "data");
    mkdirSync(path.join(dataDir, "db"), { recursive: true });

    const live = await open(path.join(dataDir, "db"));
    const [ws] = await live.db.insert(schema.workspaces).values({ name: "Backup Co" }).returning();
    await live.db.insert(schema.customers).values([
      { workspaceId: ws!.id, stripeId: "cus_backup1", email: "a@example.com", mrrCents: 4900 },
      { workspaceId: ws!.id, stripeId: "cus_backup2", email: "b@example.com", mrrCents: 9900 },
    ]);
    // Stop the app first: PGlite is one process, and a copy of an open database can be torn.
    await live.pg.close();

    const archive = path.join(root, "openretain-backup.tar.gz");
    execFileSync("tar", ["-czf", archive, "-C", dataDir, "db"]);

    const restoredDir = path.join(root, "restored");
    mkdirSync(restoredDir);
    execFileSync("tar", ["-xzf", archive, "-C", restoredDir]);

    const restored = await open(path.join(restoredDir, "db"));
    try {
      const customers = await restored.db.select().from(schema.customers).orderBy(schema.customers.stripeId);
      expect(customers.map((c) => [c.stripeId, c.email, c.mrrCents])).toEqual([
        ["cus_backup1", "a@example.com", 4900],
        ["cus_backup2", "b@example.com", 9900],
      ]);
      expect((await restored.db.select().from(schema.workspaces))[0]!.name).toBe("Backup Co");
      const journal = JSON.parse(readFileSync(path.join(migrationsFolder, "meta", "_journal.json"), "utf8")) as { entries: unknown[] };
      const applied = await restored.pg.query<{ n: number }>("select count(*)::int as n from drizzle.__drizzle_migrations");
      expect(applied.rows[0]!.n).toBe(journal.entries.length);
    } finally {
      await restored.pg.close();
    }
  }, 60_000);
});
