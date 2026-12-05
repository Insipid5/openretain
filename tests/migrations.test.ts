import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

/*
 * Upgrades keep what existing installs had: the migrations are applied one by one to a fresh database, with rows made
 * the way an older version made them, and the rows are checked after the migration that changes their meaning.
 */
const dir = path.join(process.cwd(), "drizzle");
const files = readdirSync(dir)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f))
  .sort();

async function applyUpTo(db: PGlite, lastIndex: number, firstIndex = 0) {
  for (const f of files.slice(firstIndex, lastIndex + 1)) {
    for (const stmt of readFileSync(path.join(dir, f), "utf8").split("--> statement-breakpoint")) if (stmt.trim()) await db.exec(stmt);
  }
}
const indexOf = (prefix: string) => files.findIndex((f) => f.startsWith(prefix));

describe("upgrades", () => {
  it("API tokens made before scopes keep customer-level reads; tokens made after default to aggregate metrics", async () => {
    const db = new PGlite();
    const scopes = indexOf("0014_");
    expect(scopes).toBeGreaterThan(0);
    await applyUpTo(db, scopes - 1);
    await db.exec(`insert into workspaces (name) values ('Acme'); insert into api_tokens (workspace_id, name, token_hash, prefix) values (1, 'old', 'h1', 'or_old')`);
    await applyUpTo(db, scopes, scopes);
    await db.exec(`insert into api_tokens (workspace_id, name, token_hash, prefix) values (1, 'new', 'h2', 'or_new')`);
    const rows = (await db.query<{ name: string; scopes: string }>(`select name, scopes from api_tokens order by id`)).rows;
    expect(rows).toEqual([
      { name: "old", scopes: "metrics:read,customers:read" },
      { name: "new", scopes: "metrics:read" },
    ]);
    await db.close();
  });

  it("legacy customer hashes stay on in workspaces that had them, and start off in new ones", async () => {
    const db = new PGlite();
    const off = indexOf("0013_");
    await applyUpTo(db, off - 1);
    await db.exec(`insert into workspaces (name) values ('Old'), ('New'); insert into retention_settings (workspace_id, public_id) values (1, 'ws_old')`);
    await applyUpTo(db, off, off);
    await db.exec(`insert into retention_settings (workspace_id, public_id) values (2, 'ws_new')`);
    const rows = (await db.query<{ public_id: string; legacy_hashes: boolean }>(`select public_id, legacy_hashes from retention_settings order by workspace_id`)).rows;
    expect(rows).toEqual([
      { public_id: "ws_old", legacy_hashes: true },
      { public_id: "ws_new", legacy_hashes: false },
    ]);
    await db.close();
  });
});
