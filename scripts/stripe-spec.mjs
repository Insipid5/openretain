#!/usr/bin/env node
/*
 * Pins a trimmed copy of Stripe's official OpenAPI spec for the contract test (tests/stripe-contract.test.ts), so CI
 * never needs the network. Keeps the paths OpenRetain calls (with their parameters, request bodies and 200 responses),
 * the objects webhook payloads carry, the webhook endpoint's event list and every schema they reference; drops the
 * descriptions. Run it again when STRIPE_API_VERSION (src/lib/stripe.ts) moves to a newer version:
 *
 *   node scripts/stripe-spec.mjs                 # the pinned tag below -> tests/stripe-spec/spec.json
 *   node scripts/stripe-spec.mjs --tag v2100 --out /tmp/next.json   # another release of github.com/stripe/openapi
 *   node scripts/stripe-spec.mjs --from ./spec3.json                # a spec3.json already downloaded
 *
 * Tags of github.com/stripe/openapi count up; v2017 is the last release of 2025-08-27.basil (v2018 is clover).
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const PINNED_TAG = "v2017";
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const tag = opt("--tag") ?? PINNED_TAG;
const out = opt("--out") ?? path.join(import.meta.dirname, "..", "tests", "stripe-spec", "spec.json");
const from = opt("--from");

/** Every path RestStripe calls (src/lib/stripe.ts) and the key check's probes (src/lib/stripe-requirements.ts). */
const PATHS = [
  "/v1/customers",
  "/v1/customers/{customer}",
  "/v1/subscriptions",
  "/v1/subscriptions/{subscription_exposed_id}",
  "/v1/products",
  "/v1/products/{id}",
  "/v1/coupons",
  "/v1/invoices",
  "/v1/invoices/{invoice}",
  "/v1/invoices/{invoice}/pay",
  "/v1/billing_portal/sessions",
  "/v1/billing_portal/configurations",
  "/v1/checkout/sessions",
  "/v1/payment_methods",
  "/v1/payment_intents",
  "/v1/subscription_schedules/{schedule}",
  "/v1/subscription_schedules/{schedule}/release",
  // Only for the list of event types an endpoint can send.
  "/v1/webhook_endpoints",
];
/** The objects webhook payloads carry (data.object) and the event envelope. */
const OBJECTS = ["event", "invoice", "subscription", "discount", "payment_method", "customer", "deleted_customer"];

const raw = from
  ? readFileSync(from, "utf8")
  : await (async () => {
      const url = `https://raw.githubusercontent.com/stripe/openapi/${tag}/openapi/spec3.json`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      return res.text();
    })();
const spec = JSON.parse(raw);

const strip = (v) => {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === "object") {
    const o = {};
    for (const [k, x] of Object.entries(v)) if (k !== "description" && k !== "x-stripeBypassValidation") o[k] = strip(x);
    return o;
  }
  return v;
};

const paths = {};
for (const p of PATHS) {
  const item = spec.paths[p];
  if (!item) throw new Error(`${p} is not in the spec (${spec.info.version})`);
  paths[p] = {};
  for (const [method, op] of Object.entries(item)) {
    if (p === "/v1/webhook_endpoints" && method !== "post") continue;
    const { parameters, requestBody, responses } = op;
    paths[p][method] = strip({ parameters, requestBody, responses: { 200: responses["200"] } });
  }
}
const keep = new Set();
const visit = (v) => {
  if (Array.isArray(v)) return v.forEach(visit);
  if (!v || typeof v !== "object") return;
  if (typeof v.$ref === "string") {
    const name = v.$ref.replace("#/components/schemas/", "");
    if (!keep.has(name)) {
      keep.add(name);
      visit(spec.components.schemas[name]);
    }
  }
  for (const x of Object.values(v)) visit(x);
};
visit(paths);
for (const o of OBJECTS) {
  keep.add(o);
  visit(spec.components.schemas[o]);
}
const schemas = {};
for (const name of [...keep].sort()) schemas[name] = strip(spec.components.schemas[name]);

const trimmed = {
  info: { version: spec.info.version, source: `https://github.com/stripe/openapi/blob/${from ? "(local file)" : tag}/openapi/spec3.json`, trimmedBy: "scripts/stripe-spec.mjs" },
  paths,
  components: { schemas },
};
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(trimmed));
console.log(`${spec.info.version}: ${Object.keys(paths).length} paths, ${keep.size} schemas -> ${out} (${(JSON.stringify(trimmed).length / 1024).toFixed(0)} KB)`);
