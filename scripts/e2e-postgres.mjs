#!/usr/bin/env node
// Runs the whole e2e suite against a real Postgres (what production uses), after a fresh build.
//   E2E_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432 npm run test:e2e:pg
// Drops and creates <slug>_e2e_demo and <slug>_e2e_auth first, so every run starts clean.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import postgres from "postgres";

const base = process.env.E2E_DATABASE_URL?.replace(/\/$/, "");
if (!base) {
  console.error("Set E2E_DATABASE_URL, e.g. postgres://postgres:postgres@127.0.0.1:5432");
  process.exit(2);
}
const slug = JSON.parse(readFileSync("package.json", "utf8")).name.replace(/[^a-z0-9]/g, "_");
const admin = postgres(`${base}/postgres`, { max: 1, onnotice: () => {} });
for (const name of ["demo", "auth"]) {
  const db = `${slug}_e2e_${name}`;
  await admin.unsafe(`drop database if exists "${db}" with (force)`);
  await admin.unsafe(`create database "${db}"`);
}
await admin.end();
execSync("npx playwright test", { stdio: "inherit", env: process.env });
