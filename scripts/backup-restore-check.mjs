#!/usr/bin/env node
/**
 * Backs up a Postgres database with pg_dump, restores the dump into a scratch database next to it, and checks that
 * every table came back with the same number of rows (and the same applied migrations). The scratch database is
 * dropped at the end. Nothing is written to the source database.
 *
 *   node scripts/backup-restore-check.mjs postgres://user:pass@host:5432/openretain
 *
 * docs/operations.md ("Backups") runs the same commands by hand; CI runs this script against its Postgres.
 * pg_dump and pg_restore must be of the server's major version: a newer pg_dump writes settings an older server does
 * not know (pg_dump 17 sets transaction_timeout, which Postgres 16 refuses on restore). The script uses PG_BIN when
 * set, else /usr/lib/postgresql/<server major>/bin when it exists (Debian and Ubuntu), else PATH, and stops with a
 * clear message when the tools it found are of another major version than the server.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import postgres from "postgres";

const source = process.argv[2] || process.env.DATABASE_URL;
if (!source) {
  console.error("Usage: node scripts/backup-restore-check.mjs <postgres url of the database to back up>");
  process.exit(2);
}
const src = new URL(source);
const scratchName = `${src.pathname.slice(1) || "postgres"}_restore_check_${process.pid}`;
const scratch = new URL(source);
scratch.pathname = `/${scratchName}`;
const admin = new URL(source);
admin.pathname = "/postgres";

const dir = mkdtempSync(path.join(tmpdir(), "openretain-backup-"));
const dump = path.join(dir, "openretain.dump");

async function counts(url) {
  const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });
  try {
    const tables = await sql`select table_schema, table_name from information_schema.tables
      where table_type = 'BASE TABLE' and table_schema in ('public', 'drizzle') order by 1, 2`;
    const out = {};
    for (const t of tables) {
      const [row] = await sql.unsafe(`select count(*)::int as n from "${t.table_schema}"."${t.table_name}"`);
      out[`${t.table_schema}.${t.table_name}`] = row.n;
    }
    return out;
  } finally {
    await sql.end();
  }
}

/** The major version of a server version number (160004 -> 16) or of `pg_dump --version` output ("pg_dump (PostgreSQL) 17.2" -> 17). */
function majorOf(v) {
  const s = String(v).trim();
  if (/^\d{5,6}$/.test(s)) return Math.floor(Number(s) / 10000);
  const m = /(\d+)(?:\.\d+)?/.exec(s.replace(/^[^)]*\)\s*/, ""));
  return m ? Number(m[1]) : null;
}

const adminSql = postgres(admin.toString(), { max: 1, onnotice: () => {} });
const [{ server_version_num: serverNum }] = await adminSql`show server_version_num`;
const serverMajor = majorOf(serverNum);
const binDir = process.env.PG_BIN || (existsSync(`/usr/lib/postgresql/${serverMajor}/bin/pg_dump`) ? `/usr/lib/postgresql/${serverMajor}/bin` : "");
const bin = (name) => (binDir ? path.join(binDir, name) : name);
for (const tool of ["pg_dump", "pg_restore"]) {
  let out = "";
  try {
    out = execFileSync(bin(tool), ["--version"], { encoding: "utf8" });
  } catch {
    console.error(`${bin(tool)} was not found. Install the PostgreSQL ${serverMajor} client tools (e.g. postgresql-client-${serverMajor}) or set PG_BIN to their folder.`);
    await adminSql.end();
    process.exit(2);
  }
  if (majorOf(out) !== serverMajor) {
    console.error(
      `${bin(tool)} is version ${majorOf(out)}, the server is PostgreSQL ${serverMajor}. Use the client tools of the server's major version ` +
        `(postgresql-client-${serverMajor}, or PG_BIN=/usr/lib/postgresql/${serverMajor}/bin): a dump from a newer pg_dump can fail to restore into an older server.`,
    );
    await adminSql.end();
    process.exit(2);
  }
}
console.log(`server PostgreSQL ${serverMajor}; tools from ${binDir || "PATH"}`);

let failed = false;
try {
  // 1. The backup: one compressed custom-format file.
  execFileSync(bin("pg_dump"), ["--format=custom", "--no-owner", "--no-privileges", "--file", dump, source], { stdio: "inherit" });
  console.log(`backup: ${dump} (${statSync(dump).size} bytes)`);

  // 2. The restore, into an empty database.
  await adminSql.unsafe(`create database "${scratchName}"`);
  execFileSync(bin("pg_restore"), ["--no-owner", "--no-privileges", "--exit-on-error", "--dbname", scratch.toString(), dump], { stdio: "inherit" });

  // 3. The check: same tables, same row counts.
  const [before, after] = await Promise.all([counts(src), counts(scratch)]);
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  for (const n of names) {
    const ok = before[n] === after[n];
    if (!ok) failed = true;
    console.log(`${ok ? "ok  " : "DIFF"} ${n}: ${before[n] ?? "missing"} -> ${after[n] ?? "missing"}`);
  }
  if (!names.includes("drizzle.__drizzle_migrations")) {
    failed = true;
    console.log("DIFF drizzle.__drizzle_migrations: not found (is this an OpenRetain database?)");
  }
  console.log(failed ? "restore check FAILED" : `restore check passed: ${names.length} tables`);
} finally {
  await adminSql.unsafe(`drop database if exists "${scratchName}"`).catch(() => {});
  await adminSql.end();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
