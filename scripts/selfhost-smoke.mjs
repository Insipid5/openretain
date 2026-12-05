#!/usr/bin/env node
/*
 * Self-host smoke test: starts a fresh install the way the README documents it, runs selfhost/smoke.spec.ts against
 * it (health, owner setup with the one-time token from the server log, sign-in, setup checks, the cron endpoint, a
 * signed Stripe webhook), stops and starts it again and checks that the owner, the saved secret and the webhook log
 * survived and that setup stays closed. Never calls Stripe or a mail provider.
 *
 *   node scripts/selfhost-smoke.mjs docker   # docker compose (app + Postgres), with a .env of its own
 *   node scripts/selfhost-smoke.mjs node     # npm start on DATABASE_URL (an empty Postgres database); run npm run build first
 *
 * Env: SMOKE_PORT (default 3390), SMOKE_IMAGE (docker: use this image instead of building), PW_CHROMIUM_PATH.
 * Everything it starts is stopped again, also when a step fails (docker: `down -v` removes the smoke volume).
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const mode = process.argv[2];
if (mode !== "docker" && mode !== "node") {
  console.error("Usage: node scripts/selfhost-smoke.mjs docker|node");
  process.exit(2);
}
const root = path.join(import.meta.dirname, "..");
const port = Number(process.env.SMOKE_PORT ?? 3390);
const url = `http://127.0.0.1:${port}`;
// The README's settings: no ADMIN_PASSWORD, so the server prints a one-time setup token to its log.
const settings = {
  APP_SECRET: randomBytes(32).toString("base64"),
  PUBLIC_URL: "https://retain.smoke.example",
  CRON_SECRET: `cron-${randomBytes(12).toString("hex")}`,
};
const ownerPassword = `smoke-owner-${randomBytes(9).toString("hex")}`;
let setupToken = "";

/** The one-time token from the server log line "[setup] ... create the owner account: <token>". */
function tokenFromLog(log) {
  const m = /create the owner account: ([A-Za-z0-9_-]{16,})/.exec(log);
  if (!m) throw new Error("The server log has no one-time setup token.");
  return m[1];
}
const tmp = mkdtempSync(path.join(tmpdir(), "openretain-smoke-"));

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} exited with ${r.status}`);
};

async function waitForHealth(timeoutMs = 180_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${url}/api/health did not answer 200 within ${timeoutMs / 1000} s`);
}

function smoke(phase) {
  console.log(`\n== smoke test (${phase}) against ${url}`);
  run("npx", ["playwright", "test", "-c", "playwright.selfhost.config.ts"], {
    env: {
      ...process.env,
      SMOKE_URL: url,
      SMOKE_PHASE: phase,
      SMOKE_SETUP_TOKEN: setupToken,
      SMOKE_OWNER_PASSWORD: ownerPassword,
      SMOKE_CRON_SECRET: settings.CRON_SECRET,
      SMOKE_PUBLIC_URL: settings.PUBLIC_URL,
    },
  });
}

/* ------------------------------------------------------------------------------------------ docker */

async function docker() {
  // The README's .env, in a folder of its own so a real .env next to docker-compose.yml is never touched.
  const envFile = path.join(tmp, ".env");
  writeFileSync(envFile, Object.entries(settings).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
  const override = path.join(tmp, "compose.smoke.yml");
  writeFileSync(override, `services:\n  app:\n    ports: !override ["127.0.0.1:${port}:3000"]\n${process.env.SMOKE_IMAGE ? `    image: ${process.env.SMOKE_IMAGE}\n` : ""}`);
  const compose = (...args) => run("docker", ["compose", "-p", "openretain-smoke", "--env-file", envFile, "-f", "docker-compose.yml", "-f", override, ...args]);
  try {
    compose("up", "-d", ...(process.env.SMOKE_IMAGE ? ["--no-build"] : ["--build"]));
    await waitForHealth();
    const logs = spawnSync("docker", ["compose", "-p", "openretain-smoke", "--env-file", envFile, "-f", "docker-compose.yml", "-f", override, "logs", "--no-color", "app"], { cwd: root, encoding: "utf8" });
    setupToken = tokenFromLog(`${logs.stdout}${logs.stderr}`);
    smoke("fresh");
    // Containers removed and created again; the database volume stays.
    compose("down");
    compose("up", "-d", "--no-build");
    await waitForHealth();
    smoke("after-restart");
  } finally {
    spawnSync("docker", ["compose", "-p", "openretain-smoke", "--env-file", envFile, "-f", "docker-compose.yml", "-f", override, "logs", "--no-color", "--tail", "40", "app"], { cwd: root, stdio: "inherit" });
    spawnSync("docker", ["compose", "-p", "openretain-smoke", "--env-file", envFile, "-f", "docker-compose.yml", "-f", override, "down", "-v"], { cwd: root, stdio: "inherit" });
  }
}

/* -------------------------------------------------------------------------------------------- node */

async function node() {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL to an empty Postgres database.");
  let log = "";
  const start = () => {
    const child = spawn("npx", ["next", "start", "-H", "127.0.0.1", "-p", String(port)], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...settings, ADMIN_PASSWORD: "", SETUP_TOKEN: "", NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", DATA_DIR: path.join(tmp, "data") },
      detached: true,
    });
    for (const s of [child.stdout, child.stderr])
      s.on("data", (d) => {
        log += d;
        process.stdout.write(d);
      });
    return child;
  };
  const stop = async (child) => {
    if (child.exitCode !== null) return;
    process.kill(-child.pid, "SIGTERM");
    await new Promise((r) => child.once("exit", r));
  };
  let child = start();
  try {
    await waitForHealth();
    setupToken = tokenFromLog(log);
    smoke("fresh");
    await stop(child);
    child = start();
    await waitForHealth();
    smoke("after-restart");
  } finally {
    await stop(child);
  }
}

try {
  await (mode === "docker" ? docker() : node());
  console.log("\nself-host smoke test passed");
} catch (err) {
  console.error(`\nself-host smoke test failed: ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
