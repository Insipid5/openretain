import { describe, expect, it } from "vitest";
import { dayParam, tsParam } from "@/db/sql-params";

/*
 * Runs against a real Postgres when TEST_DATABASE_URL is set (CI's postgres job). PGlite accepts a JS
 * Date inside a raw sql`` template; postgres-js throws. This is the class of bug that crashed OpenMargin's
 * /data-health page only in production.
 */
const url = process.env.TEST_DATABASE_URL;

describe("raw SQL parameters", () => {
  it("tsParam/dayParam produce strings Postgres casts", () => {
    expect(tsParam(new Date(Date.UTC(2026, 11, 3, 10)))).toBe("2026-12-03T10:00:00.000Z");
    expect(dayParam(new Date(Date.UTC(2026, 11, 3, 10)))).toBe("2026-12-03");
  });
  it.skipIf(!url)("a raw query with tsParam runs on real Postgres; a raw Date does not", async () => {
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { sql } = await import("drizzle-orm");
    const client = postgres(url!, { max: 1, onnotice: () => {} });
    const db = drizzle(client);
    try {
      const since = new Date(Date.UTC(2026, 0, 1));
      const ok = await db.execute(sql`select ${tsParam(since)}::timestamptz < now() as ok`);
      expect(Array.from(ok)[0]).toEqual({ ok: true });
      await expect(db.execute(sql`select ${since as unknown as string}::timestamptz as d`)).rejects.toThrow();
    } finally {
      await client.end();
    }
  });
});
