import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/*
 * The Stripe contract, checked against Stripe's own OpenAPI spec (github.com/stripe/openapi), pinned and trimmed in
 * tests/stripe-spec/spec.json by scripts/stripe-spec.mjs, so this needs no network:
 * - every request RestStripe makes: path and method exist, every form parameter (nested ones such as
 *   discounts[0][coupon] included) and query parameter is one Stripe knows, with a valid type and enum value;
 * - every expand[] path names expandable fields, at most four levels deep;
 * - every field the code reads from a response or a webhook payload exists on that object (a response is generated
 *   from the spec, field by field, as the code reads it; a payload is a realistic event under a reading guard);
 * - the status, billing_reason and event-type strings the code compares with are values Stripe sends.
 * STRIPE_SPEC=/path/to/trimmed.json runs the same checks against another API version (an upgrade check).
 */
process.env.DEMO = "true";
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "openretain-contract-"));
process.env.APP_SECRET = "integration-test-secret-0123456789abcdef";

/* ------------------------------------------------------------------------------------------- the spec */

type Schema = {
  $ref?: string;
  type?: string;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  additionalProperties?: boolean | Schema;
  items?: Schema;
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
  nullable?: boolean;
  title?: string;
  "x-expandableFields"?: string[];
};
type Param = { name: string; in: string; schema: Schema; required?: boolean };
type Op = { parameters?: Param[]; requestBody?: { content: Record<string, { schema: Schema }> }; responses: { 200: { content: Record<string, { schema: Schema }> } } };
const SPEC_FILE = process.env.STRIPE_SPEC ?? path.join(import.meta.dirname, "stripe-spec", "spec.json");
const spec = JSON.parse(readFileSync(SPEC_FILE, "utf8")) as { info: { version: string }; paths: Record<string, Record<string, Op>>; components: { schemas: Record<string, Schema> } };
const schemas = spec.components.schemas;

const resolve = (s: Schema): Schema => {
  let x = s;
  while (x.$ref) x = schemas[x.$ref.replace("#/components/schemas/", "")]!;
  return x;
};
/** The alternatives of a schema (anyOf / oneOf flattened, refs resolved). */
function variants(s: Schema): Schema[] {
  const r = resolve(s);
  const alts = r.anyOf ?? r.oneOf;
  if (alts) return alts.flatMap(variants);
  if (r.allOf) return [{ type: "object", properties: Object.assign({}, ...r.allOf.map((a) => resolve(a).properties ?? {})) }];
  return [r];
}
const isObject = (s: Schema) => s.type === "object" || Boolean(s.properties);
const objectVariants = (s: Schema) => variants(s).filter(isObject);
const propsOf = (objs: Schema[]) => new Set(objs.flatMap((o) => Object.keys(o.properties ?? {})));

/* ---------------------------------------------------------------- reads of fields that do not exist */

/**
 * Fields the code reads on purpose although this API version has none: fallbacks for payloads of other versions.
 * Each must really be missing from the pinned spec (checked below), or the entry goes.
 */
const OTHER_VERSIONS: Record<string, string> = {
  "invoice.subscription": "webhook payloads of endpoints on versions before 2025-03-31.basil",
  "invoice.payment_intent": "webhook payloads of endpoints on versions before 2025-03-31.basil",
  "invoice.paid_out_of_band": "webhook payloads of endpoints on versions before 2025-03-31.basil (a payment marked as made outside Stripe)",
  "subscription.current_period_end": "responses before 2025-03-31.basil (moved onto the items)",
  "discount.source": "discounts of versions after basil (coupon moved under source)",
};

const unknownReads = new Set<string>();
/** Property names that frameworks and matchers probe on any object; never a field read. */
const PROBES = new Set(["then", "toJSON", "constructor", "asymmetricMatch", "$$typeof", "nodeType", "tagName", "@@__IMMUTABLE_ITERABLE__@@", "@@__IMMUTABLE_RECORD__@@", "_isMockFunction", "toString", "valueOf", "inspect"]);

const nameOf = (objs: Schema[], at: string) => objs.find((o) => o.title)?.title ?? (at || "root");
const titleKey = (objs: Schema[]) => {
  // The schema's name in components (e.g. "invoice"), so the allowlist reads like the API reference.
  for (const [name, s] of Object.entries(schemas)) if (objs.includes(s)) return name;
  return null;
};

/** A guard over a real payload: every key read must exist on the object's schema. */
function guard<T>(value: T, schema: Schema, at = ""): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const items = variants(schema).find((v) => v.type === "array")?.items;
    return (items ? value.map((x, i) => guard(x, items, `${at}[${i}]`)) : value) as T;
  }
  const objs = objectVariants(schema);
  if (!objs.length) return value;
  const props = propsOf(objs);
  const free = objs.some((o) => o.additionalProperties && typeof o.additionalProperties === "object") || (!props.size && objs.some((o) => o.additionalProperties !== false));
  return new Proxy(value as object, {
    get(t, key, recv) {
      const v = Reflect.get(t, key, recv);
      if (typeof key === "symbol" || PROBES.has(key)) return v;
      if (!props.has(key)) {
        if (!free) unknownReads.add(`${titleKey(objs) ?? nameOf(objs, at)}.${key}`);
        return v;
      }
      const sub = objs.map((o) => o.properties?.[key]).find(Boolean)!;
      return guard(v, sub, `${at}.${key}`);
    },
  }) as T;
}

/* ------------------------------------------------------------- generated responses, read field by field */

/** A response generated lazily from its schema: a field exists only when read, expandable ones expanded per expand[]. */
function generate(schema: Schema, at: string, expand: Set<string>): unknown {
  const vs = variants(schema);
  const objs = vs.filter(isObject);
  const str = vs.find((v) => v.type === "string");
  if (objs.length && str && !expand.has(at)) return str.enum ? str.enum[0] : `id_${at.replace(/\W/g, "_") || "root"}`;
  if (objs.length) return lazyObject(objs, at, expand);
  const v = vs[0]!;
  if (v.type === "array") return [generate(v.items!, at, expand)];
  if (v.enum) return v.enum[0];
  if (v.type === "integer" || v.type === "number") return 1_700_000_000;
  if (v.type === "boolean") return false;
  return `x_${at.split(".").at(-1)}`;
}
function lazyObject(objs: Schema[], at: string, expand: Set<string>) {
  // Values come from the first alternative (a customer, not a deleted one); keys of any alternative may be read.
  const first = objs[0]!;
  const props = propsOf(objs);
  const cache = new Map<string, unknown>();
  return new Proxy(
    {},
    {
      get(_t, key) {
        if (typeof key === "symbol" || PROBES.has(key)) return undefined;
        if (!props.has(key)) {
          // A map (metadata): any key may be read, and an unset one is undefined.
          if (!objs.some((o) => o.additionalProperties && typeof o.additionalProperties === "object")) unknownReads.add(`${titleKey(objs) ?? nameOf(objs, at)}.${key}`);
          return undefined;
        }
        const sub = first.properties?.[key];
        if (!sub) return undefined;
        const p = at ? `${at}.${key}` : key;
        if (!cache.has(key)) cache.set(key, generate(sub, p, expand));
        return cache.get(key);
      },
      has(_t, key) {
        return typeof key === "string" && Boolean(first.properties?.[key]);
      },
    },
  );
}

/* --------------------------------------------------------------------------------------- requests */

interface Call {
  method: string;
  path: string;
  template: string | null;
  params: Record<string, unknown>;
  problems: string[];
}
const calls: Call[] = [];

/** a[b][0][c]=x -> { a: { b: [ { c: "x" } ] } } */
function parseForm(qs: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const pair of qs.split("&").filter(Boolean)) {
    const [k, v = ""] = pair.split("=").map(decodeURIComponent) as [string, string?];
    const keys = k.replace(/\]/g, "").split("[");
    let node: Record<string, unknown> | unknown[] = root;
    keys.forEach((key, i) => {
      const last = i === keys.length - 1;
      const nextIsIndex = !last && /^\d+$/.test(keys[i + 1]!);
      const slot = node as Record<string, unknown>;
      if (last) slot[key] = v;
      else {
        slot[key] ??= nextIsIndex ? [] : {};
        node = slot[key] as Record<string, unknown>;
      }
    });
  }
  return root;
}

/** Problems of a form value against its schema ([] when it fits one alternative). */
function check(value: unknown, schema: Schema, at: string): string[] {
  const vs = variants(schema);
  let best: string[] | null = null;
  for (const v of vs) {
    const p = checkOne(value, v, at);
    if (!p.length) return [];
    if (!best || p.length < best.length) best = p;
  }
  return best ?? [`${at}: no schema`];
}
function checkOne(value: unknown, s: Schema, at: string): string[] {
  if (Array.isArray(value)) {
    if (s.type !== "array") return [`${at}: Stripe expects ${s.type ?? "an object"}, not a list`];
    return value.flatMap((x, i) => check(x, s.items!, `${at}[${i}]`));
  }
  if (value !== null && typeof value === "object") {
    if (!isObject(s)) return [`${at}: Stripe expects ${s.type}, not an object`];
    const out: string[] = [];
    for (const [k, x] of Object.entries(value)) {
      const sub = s.properties?.[k];
      if (sub) out.push(...check(x, sub, `${at}[${k}]`));
      else if (!s.additionalProperties) out.push(`${at}[${k}]: unknown parameter`);
    }
    return out;
  }
  const str = String(value);
  if (s.enum) return s.enum.includes(str) ? [] : [`${at}=${str}: not one of ${s.enum.join(", ")}`];
  if (s.type === "integer") return /^-?\d+$/.test(str) ? [] : [`${at}=${str}: not an integer`];
  if (s.type === "number") return Number.isFinite(Number(str)) ? [] : [`${at}=${str}: not a number`];
  if (s.type === "boolean") return str === "true" || str === "false" ? [] : [`${at}=${str}: not a boolean`];
  if (s.type === "string") return [];
  if (isObject(s) || s.type === "array") return [`${at}=${str}: Stripe expects ${s.type ?? "an object"}`];
  return [];
}

/** Problems of an expand[] path: each step an expandable field (or a list's data), at most four levels. */
function checkExpand(root: Schema, p: string): string[] {
  const steps = p.split(".");
  if (steps.length > 4) return [`expand ${p}: ${steps.length} levels (Stripe allows four)`];
  let cur = root;
  for (const step of steps) {
    const objs = objectVariants(cur);
    const field = objs.map((o) => o.properties?.[step]).find(Boolean);
    if (!field) return [`expand ${p}: ${step} is not a field`];
    const expandable = objs.some((o) => o["x-expandableFields"]?.includes(step));
    const listData = step === "data" && variants(field).some((v) => v.type === "array");
    if (!expandable && !listData) return [`expand ${p}: ${step} is not expandable`];
    let next = field;
    const arr = variants(next).find((v) => v.type === "array");
    if (arr) next = arr.items!;
    cur = { anyOf: objectVariants(next) };
  }
  return [];
}

function templateOf(method: string, p: string): string | null {
  for (const t of Object.keys(spec.paths)) {
    const re = new RegExp(`^${t.replace(/\{[^}]+\}/g, "[^/]+")}$`);
    if (re.test(p) && spec.paths[t]![method]) return t;
  }
  return null;
}

/** The HTTP client RestStripe gets: checks the request, answers with a response generated from the spec. */
const contractFetch = async (url: string, init: { method?: string; body?: string } = {}) => {
  const u = new URL(url);
  const method = (init.method ?? "GET").toLowerCase();
  const p = u.pathname;
  const template = templateOf(method, p);
  const params = parseForm(method === "get" ? u.search.slice(1) : (init.body ?? ""));
  const problems: string[] = [];
  calls.push({ method, path: p, template, params, problems });
  if (!template) {
    problems.push(`${method.toUpperCase()} ${p}: no such endpoint`);
    return new Response("{}", { status: 404 });
  }
  const op = spec.paths[template]![method]!;
  if (method === "get") {
    if (init.body) problems.push("GET with a body");
    for (const [k, v] of Object.entries(params)) {
      const param = op.parameters?.find((x) => x.in === "query" && x.name === k);
      if (!param) problems.push(`?${k}: unknown query parameter`);
      else problems.push(...check(v, param.schema, k));
    }
  } else {
    if (u.search) problems.push("POST with a query string");
    const body = op.requestBody?.content["application/x-www-form-urlencoded"]?.schema;
    if (!body) problems.push("no form body accepted");
    else problems.push(...check(params, body, "body").map((x) => x.replace(/^body\[([^\]]+)\]/, "$1")));
  }
  const respSchema = op.responses[200].content["application/json"]!.schema;
  const expand = ((params.expand as string[] | undefined) ?? []).map(String);
  for (const e of expand) problems.push(...checkExpand(respSchema, e));
  // Every step of an expand path is expanded (Stripe expands the parents of an expanded field too).
  const expanded = new Set(expand.flatMap((e) => e.split(".").map((_, i, all) => all.slice(0, i + 1).join("."))));
  const body = generate(respSchema, "", expanded);
  return { ok: true, status: 200, headers: new Headers(), json: async () => body } as unknown as Response;
};

/* ------------------------------------------------------------------------------------------- tests */

type Stripe = typeof import("@/lib/stripe");
let S: Stripe;
let svc: typeof import("@/lib/retention/service");
let req: typeof import("@/lib/stripe-requirements");

beforeAll(async () => {
  S = await import("@/lib/stripe");
  svc = await import("@/lib/retention/service");
  req = await import("@/lib/stripe-requirements");
}, 60_000);

describe(`Stripe contract (${spec.info.version})`, () => {
  it("the pinned spec is the API version the client sends", () => {
    // The spec is the last release of the same named version: within a version Stripe only adds.
    if (!process.env.STRIPE_SPEC) expect(spec.info.version.split(".")[1]).toBe(S.STRIPE_API_VERSION.split(".")[1]);
  });

  it("every request RestStripe makes is a known endpoint with known parameters and valid expand paths", async () => {
    calls.length = 0;
    unknownReads.clear();
    const stripe = new S.RestStripe("rk_test_contract0123456789", contractFetch, () => new Date("2026-06-15T12:00:00Z"));
    await stripe.customer("cus_contract");
    await stripe.listCustomers(null, 100, new Map());
    await stripe.listCustomers("cus_after", 50, new Map(), { lean: true });
    await stripe.applyDiscount("sub_c", 25, 3);
    await stripe.pause("sub_c", 2);
    await stripe.switchPlan("sub_c", "si_c", "price_c");
    await stripe.extendTrial("sub_c", 14);
    await stripe.cancelAtPeriodEnd("sub_c");
    // The same writes with an action id: the idempotency marker in the subscription's metadata is a known parameter.
    const w = { actionId: "cs_contract", at: new Date("2026-06-15T12:00:00Z") };
    await stripe.applyDiscount("sub_c", 25, 3, w);
    await stripe.pause("sub_c", 2, w);
    await stripe.switchPlan("sub_c", "si_c", "price_c", w);
    await stripe.extendTrial("sub_c", 14, w);
    await stripe.cancelAtPeriodEnd("sub_c", w);
    // A scheduled subscription's cancel: its phases are read, then the schedule released.
    const snap = await stripe.scheduleSnapshot("sub_sched_c");
    expect(Array.isArray(snap.phases)).toBe(true);
    await stripe.releaseSchedule("sub_sched_c", w);
    await stripe.updateCardUrl("cus_c", "https://retain.example.com/back");
    await stripe.invoiceStatus("in_c");
    await stripe.paymentFailureReason("in_c");
    await stripe.paymentActionUrl("in_c");
    await stripe.payInvoice("in_c");
    await stripe.comebackCheckout({ customerId: "cus_c", priceId: "price_c", quantity: 2, percentOff: 20, months: 3, successUrl: "https://retain.example.com/u/done", cancelUrl: "https://retain.example.com/u/back" });
    await stripe.comebackCheckout({ customerId: "cus_c", priceId: "price_c", quantity: 1, percentOff: 0, months: 0, successUrl: "https://retain.example.com/u/done", cancelUrl: "https://retain.example.com/u/back" });
    await stripe.checkPermissions();

    // The nested form parameters this check exists for were really sent.
    const sent = calls.map((c) => `${c.method.toUpperCase()} ${c.template} ${JSON.stringify(c.params)}`).join("\n");
    expect(sent).toContain('"discounts":[{"discount":');
    expect(sent).toContain('{"coupon":"x_id"}');
    expect(sent).toContain('"line_items":[{"price":"price_c","quantity":"2"}]');
    expect(sent).toContain('"expand":["data.subscriptions","data.subscriptions.data.discounts"]');
    expect(new Set(calls.map((c) => c.template))).toEqual(
      new Set([
        "/v1/customers/{customer}",
        "/v1/subscriptions",
        "/v1/products/{id}",
        "/v1/customers",
        "/v1/products",
        "/v1/coupons",
        "/v1/subscriptions/{subscription_exposed_id}",
        "/v1/billing_portal/sessions",
        "/v1/invoices/{invoice}",
        "/v1/invoices/{invoice}/pay",
        "/v1/checkout/sessions",
        "/v1/invoices",
        "/v1/billing_portal/configurations",
        "/v1/payment_methods",
        "/v1/payment_intents",
        "/v1/subscription_schedules/{schedule}",
        "/v1/subscription_schedules/{schedule}/release",
      ]),
    );
    expect(calls.flatMap((c) => c.problems.map((p) => `${c.method.toUpperCase()} ${c.path}: ${p}`))).toEqual([]);
    expect([...unknownReads].filter((r) => !OTHER_VERSIONS[r])).toEqual([]);
  });

  it("the expand check itself catches a removed field, a field that cannot be expanded and a fifth level", () => {
    const sub = spec.paths["/v1/subscriptions/{subscription_exposed_id}"]!.get!.responses[200].content["application/json"]!.schema;
    expect(checkExpand(sub, "discount")[0]).toMatch(/not a field/);
    expect(checkExpand(sub, "status")[0]).toMatch(/not expandable/);
    const list = spec.paths["/v1/customers"]!.get!.responses[200].content["application/json"]!.schema;
    expect(checkExpand(list, "data.subscriptions.data.items.data")[0]).toMatch(/levels/);
    const body = spec.paths["/v1/subscriptions/{subscription_exposed_id}"]!.post!.requestBody!.content["application/x-www-form-urlencoded"]!.schema;
    expect(check({ coupon: "co_1" }, body, "body")).toEqual(["body[coupon]: unknown parameter"]);
    expect(check({ discounts: [{ coupon: "co_1" }], proration_behavior: "sometimes" }, body, "body")).toEqual([expect.stringMatching(/proration_behavior\]=sometimes: not one of/)]);
    // The read guards record a field the object does not have (the singular `discount` basil removed).
    unknownReads.clear();
    const g = guard({ id: "sub_1", discount: null }, schemas.subscription!) as Record<string, unknown>;
    void g.id;
    void g.discount;
    const r = lazyObject(objectVariants(schemas.subscription!), "", new Set()) as Record<string, unknown>;
    void r.status;
    void r.plan;
    expect([...unknownReads]).toEqual(["subscription.discount", "subscription.plan"]);
  });

  it("every field the webhook handler reads exists on the payload's object", async () => {
    unknownReads.clear();
    const { FakeStripe, sub } = await import("./fake-stripe");
    const fake = new FakeStripe();
    svc.setStripeForTests(() => fake);
    const { getDb } = await import("@/db");
    const { customers, failedPayments } = await import("@/db/schema");
    const db = await getDb();
    const [c] = await db
      .insert(customers)
      .values({ workspaceId: 1, stripeId: "cus_contract_wh", name: "Contract", email: "c@contract.test", status: "active", mrrCents: 9900, priceId: "price_team_m", currency: "USD" })
      .returning();
    fake.live.set("cus_contract_wh", [sub("sub_contract_wh")]);
    const t = Math.floor(Date.now() / 1000);
    const invoice = (id: string, over: Record<string, unknown> = {}) => ({
      id,
      object: "invoice",
      customer: "cus_contract_wh",
      amount_due: 9900,
      currency: "usd",
      billing_reason: "subscription_cycle",
      status: "open",
      parent: { type: "subscription_details", quote_details: null, subscription_details: { metadata: {}, subscription: "sub_contract_wh" } },
      last_finalization_error: { message: "Your card was declined.", type: "card_error" },
      ...over,
    });
    const subscription = (status: string, over: Record<string, unknown> = {}) => ({
      id: "sub_contract_wh",
      object: "subscription",
      customer: "cus_contract_wh",
      status,
      ended_at: status === "canceled" ? t : null,
      pause_collection: { behavior: "void", resumes_at: t + 30 * 86_400 },
      items: { object: "list", data: [{ id: "si_1", object: "subscription_item", quantity: 1, price: { id: "price_team_y", object: "price", currency: "usd", unit_amount: 4900, recurring: { interval: "month", interval_count: 1 } } }] },
      ...over,
    });
    const discount = { id: "di_1", object: "discount", customer: "cus_contract_wh", subscription: "sub_contract_wh", end: t + 90 * 86_400, start: t };
    const pm = { id: "pm_1", object: "payment_method", type: "card", customer: "cus_contract_wh", card: { exp_month: 4, exp_year: 2031, brand: "visa", last4: "4242" } };
    const objectSchema: Record<string, string> = { invoice: "invoice", customer: "subscription", "customer.discount": "discount", payment_method: "payment_method", charge: "charge" };
    const charge = { id: "ch_1", object: "charge", customer: "cus_contract_wh", amount: 9900, amount_refunded: 2000, currency: "usd", refunded: false };
    let n = 0;
    const send = (type: string, object: Record<string, unknown>) => {
      const kind = type.startsWith("customer.discount") ? "customer.discount" : type.split(".")[0]!;
      const ev = { id: `evt_contract_${++n}`, object: "event", type, created: t + n, livemode: false, api_version: S.STRIPE_API_VERSION, data: { object } };
      const guarded = guard(ev, schemas.event!);
      // The envelope's data.object is any object: guard it with the schema of the object this event carries.
      const obj = guard(object, schemas[objectSchema[kind]!]!);
      return svc.handleStripeEvent(1, new Proxy(guarded, { get: (tg, k, r) => (k === "data" ? new Proxy(Reflect.get(tg, k, r) as object, { get: (d, kk, rr) => (kk === "object" ? obj : Reflect.get(d, kk, rr)) }) : Reflect.get(tg, k, r)) }));
    };
    const results: string[] = [];
    // With a key (Stripe is asked) and without (the payload is all there is): both read the payload.
    for (const keyed of [true, false]) {
      svc.setStripeForTests(() => (keyed ? fake : null));
      results.push(await send("invoice.payment_failed", invoice(`in_contract_${keyed}`)));
      results.push(await send("invoice.payment_failed", invoice(`in_contract_first_${keyed}`, { billing_reason: "subscription_create" })));
      results.push(await send("invoice.paid", invoice(`in_contract_${keyed}`, { status: "paid", amount_paid: 9900, status_transitions: { paid_at: t } })));
      results.push(await send("charge.refunded", charge));
      results.push(await send("invoice.payment_failed", invoice(`in_contract_b_${keyed}`)));
      results.push(await send("invoice.voided", invoice(`in_contract_b_${keyed}`, { status: "void" })));
      results.push(await send("invoice.marked_uncollectible", invoice(`in_contract_b_${keyed}`, { status: "uncollectible" })));
      results.push(await send("customer.subscription.updated", subscription("active", { items: { object: "list", data: [{ id: "si_1", object: "subscription_item", quantity: 1, price: { id: "price_team_cheap", object: "price", currency: "usd", unit_amount: 900, recurring: { interval: "month", interval_count: 1 } } }] } })));
      results.push(await send("customer.discount.created", discount));
      results.push(await send("customer.discount.deleted", discount));
      results.push(await send("payment_method.updated", pm));
      results.push(await send("payment_method.automatically_updated", pm));
      results.push(await send("payment_method.attached", pm));
      if (keyed) fake.live.set("cus_contract_wh", []);
      results.push(await send("customer.subscription.deleted", subscription("canceled")));
      results.push(await send("customer.subscription.created", subscription("active")));
      fake.live.set("cus_contract_wh", [sub("sub_contract_wh")]);
      await db.update(customers).set({ status: "active", canceledAt: null }).where((await import("drizzle-orm")).eq(customers.id, c!.id));
    }
    svc.setStripeForTests(() => fake);
    // The handlers really ran (not ignored at the first line).
    expect(results).toEqual(expect.arrayContaining(["failed payment recorded", "recovered", "refund recorded", "marked lost", "discount end recorded", "card expiry updated", "subscription ended", "downgrade recorded"]));
    expect((await db.select().from(failedPayments)).length).toBeGreaterThan(0);
    expect([...unknownReads].filter((r) => !OTHER_VERSIONS[r])).toEqual([]);
  });

  it("fields read for other API versions are really missing from this one (else the allowlist entry goes)", () => {
    if (process.env.STRIPE_SPEC) return;
    for (const k of Object.keys(OTHER_VERSIONS)) {
      const [obj, field] = k.split(".") as [string, string];
      expect(Object.keys(schemas[obj]!.properties ?? {}), k).not.toContain(field);
    }
  });

  it("the strings the code compares with are values Stripe sends", () => {
    const status = resolve(schemas.subscription!.properties!.status!).enum as string[];
    expect(status).toEqual(expect.arrayContaining([...S.LIVE_STATUSES, "canceled", "incomplete", "incomplete_expired"]));
    expect(resolve(schemas.invoice!.properties!.billing_reason!).enum).toContain("subscription_create");
    expect(resolve(schemas.invoice!.properties!.status!).enum).toEqual(expect.arrayContaining(["open", "paid", "void", "uncollectible"]));
    // Every event the handler acts on can be selected on a webhook endpoint, and the docs list exactly those.
    const body = spec.paths["/v1/webhook_endpoints"]!.post!.requestBody!.content["application/x-www-form-urlencoded"]!.schema;
    const enabled = variants(resolve(body).properties!.enabled_events!).find((v) => v.type === "array")!.items!;
    const allowed = variants(enabled).flatMap((v) => (v.enum ?? []) as string[]);
    expect(allowed).toEqual(expect.arrayContaining([...req.WEBHOOK_EVENT_TYPES]));
    const source = readFileSync(path.join(import.meta.dirname, "..", "src", "lib", "retention", "service.ts"), "utf8");
    const handled = [...source.matchAll(/case "([a-z_.]+)":/g)].map((m) => m[1]!).filter((x) => x.includes("."));
    expect(new Set(handled)).toEqual(new Set(req.WEBHOOK_EVENT_TYPES));
  });
});
