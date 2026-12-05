import { describe, expect, it } from "vitest";
import { DEMO_CUSTOMERS, DEMO_DAYS, DEMO_MIN_DUE, demoData, demoFlows, demoLifecycle } from "@/lib/demo/seed";
import { lifecycleDue } from "@/lib/retention/lifecycle";
import { ADAPTIVE } from "@/db/schema";
import { keptShare, probabilityBest, seeded, type Arm } from "@/lib/retention/bandit";
import { AT_RISK, riskScore } from "@/lib/retention/risk";

const today = new Date("2026-12-04T12:00:00Z");

describe("demo data", () => {
  it("leaves customers due for each lifecycle email on any date (v2 review round 4, P1 2)", () => {
    const days = { cardExpiry: 35, pauseEnding: 3, winback: 30 };
    // The reviewer's dates with no pause due, month ends and starts, a leap day, and every 9 days over a year.
    const fixed = ["2027-01-12T10:00:00Z", "2027-03-31T03:00:00Z", "2027-01-30T10:00:00Z", "2026-12-31T23:30:00Z", "2027-02-01T00:00:00Z", "2028-02-29T12:00:00Z"].map((d) => new Date(d));
    const every = Array.from({ length: 41 }, (_, k) => new Date(Date.UTC(2026, 11, 5, 7) + k * 9 * 86_400_000 + k * 3_600_000));
    for (const now of [...fixed, ...every]) {
      const { people } = demoData(now);
      const extra = demoLifecycle(people, now, days);
      const n = { card: 0, pause: 0, winback: 0 };
      people.forEach((p, i) => {
        const x = extra[i]!;
        const due = lifecycleDue({ ...p, cardNoticeFor: x.cardNoticeFor ?? null, pauseNoticeFor: x.pauseNoticeFor ?? null, winbackSentAt: x.winbackSentAt ?? null, marketingOptOutAt: null }, days, now);
        if (due.card) n.card++;
        if (due.pause) n.pause++;
        if (due.winback) n.winback++;
      });
      for (const v of Object.values(n)) {
        expect(v, `${now.toISOString()} ${JSON.stringify(n)}`).toBeGreaterThanOrEqual(DEMO_MIN_DUE);
        expect(v, `${now.toISOString()} ${JSON.stringify(n)}`).toBeLessThan(20);
      }
    }
  }, 60_000);
  it("is deterministic so screenshots are stable", () => {
    expect(demoData(today)).toEqual(demoData(today));
  });
  it("looks real: customers, a few cancel flows a day, recovered and open payments", () => {
    const d = demoData(today);
    expect(d.people.length).toBe(DEMO_CUSTOMERS);
    expect(d.sessions.length).toBeGreaterThan(2500);
    const recent = d.payments.filter((p) => p.failedAt.getTime() > today.getTime() - 30 * 86_400_000).length / 30;
    expect(recent).toBeGreaterThan(2.5);
    for (const p of d.people) expect(p.mrrCents).toBeGreaterThan(0);
    const statuses = new Set(d.payments.map((p) => p.status));
    expect(statuses).toEqual(new Set(["open", "recovered", "lost"]));
    const saved = d.sessions.filter((s) => s.outcome === "saved").length;
    const decided = d.sessions.filter((s) => s.outcome).length;
    expect(saved / decided).toBeGreaterThan(0.15);
    expect(saved / decided).toBeLessThan(0.5);
  });
  it("covers two years, so the 12-month preset has a previous year to compare with", () => {
    expect(DEMO_DAYS).toBeGreaterThanOrEqual(730);
    const d = demoData(today);
    const oldest = Math.min(...d.sessions.map((s) => s.startedAt.getTime()));
    expect(today.getTime() - oldest).toBeGreaterThan(720 * 86_400_000);
  });
  it("looks like a healthy business: most customers are still active", () => {
    const d = demoData(today);
    const active = d.people.filter((p) => p.status !== "canceled").length;
    expect(active / d.people.length).toBeGreaterThan(0.7);
  });
  it("has 10 to 15 cancel attempts a day now, growing from one or two two years ago", () => {
    const d = demoData(today);
    const perDay = (fromDaysAgo: number, toDaysAgo: number) =>
      d.sessions.filter((s) => s.startedAt.getTime() >= today.getTime() - fromDaysAgo * 86_400_000 && s.startedAt.getTime() < today.getTime() - toDaysAgo * 86_400_000).length / (fromDaysAgo - toDaysAgo);
    expect(perDay(DEMO_DAYS, DEMO_DAYS - 30)).toBeGreaterThanOrEqual(0.5);
    expect(perDay(395, 365)).toBeGreaterThanOrEqual(2);
    expect(perDay(30, 0)).toBeGreaterThanOrEqual(10);
    expect(perDay(30, 0)).toBeLessThanOrEqual(16);
    expect(perDay(30, 0)).toBeGreaterThan(perDay(395, 365));
    expect(perDay(395, 365)).toBeGreaterThan(perDay(DEMO_DAYS, DEMO_DAYS - 30));
  });
  it("has adaptive answers whose sampler ends up favouring the offer that keeps more MRR per showing", () => {
    const flow = demoFlows()[0]!;
    const price = flow.reasons.find((r) => r.id === "price")!;
    expect(price.offerId).toBe(ADAPTIVE);
    expect(price.candidates).toEqual(["discount", "d15"]);
    const d = demoData(today);
    const arm = (id: string): Arm => {
      const rows = d.sessions.filter((s) => s.flow === 0 && s.reasonId === "price" && s.offerId === id && s.outcome);
      const accepted = rows.filter((s) => s.outcome === "saved").length;
      const offer = flow.offers.find((o) => o.id === id)!;
      return { id, accepted, declined: rows.length - accepted, value: accepted * keptShare(offer) };
    };
    const arms = [arm("discount"), arm("d15")];
    // Both cost 7.5% of a year's MRR when taken; the 30% discount is taken more often, so it keeps more per showing...
    const perShowing = (a: Arm) => a.value! / (a.accepted + a.declined);
    expect(perShowing(arms[0]!)).toBeGreaterThan(perShowing(arms[1]!));
    // ...and leads on the flow page, while the other one still gets shown.
    expect(probabilityBest(arms, seeded(7)).get("discount")!).toBeGreaterThan(0.8);
    expect(arms[1]!.accepted + arms[1]!.declined).toBeGreaterThan(0);
  });
  it("gives customers lifecycle facts: card expiry, pauses and discounts that end, sign-ups in the window", () => {
    const d = demoData(today);
    expect(d.people.filter((p) => p.cardExpYear === today.getUTCFullYear() && p.cardExpMonth === today.getUTCMonth() + 1).length).toBeGreaterThan(20);
    expect(d.people.filter((p) => p.pauseResumesAt && p.pauseResumesAt > today).length).toBeGreaterThan(5);
    expect(d.people.filter((p) => p.discountEndsAt && p.discountEndsAt > today).length).toBeGreaterThan(20);
    for (const p of d.people) if (p.status === "canceled") expect(p.canceledAt!.getTime()).toBeLessThanOrEqual(today.getTime());
  });
  it("is relative to today, so a long-running demo never shows an empty month", () => {
    const d = demoData(today);
    const newest = Math.max(...d.sessions.map((s) => s.startedAt.getTime()));
    expect(today.getTime() - newest).toBeLessThan(2 * 86_400_000);
  });
  it("has many distinct written answers, so the feedback page never repeats itself", () => {
    const d = demoData(today);
    expect(new Set(d.sessions.map((s) => s.feedback).filter(Boolean)).size).toBeGreaterThanOrEqual(25);
    const newest = d.sessions.filter((s) => s.feedback).slice(-8).map((s) => s.feedback);
    expect(new Set(newest).size).toBe(newest.length);
  });
  it("uses two currencies, so conversion paths run in every demo", () => {
    expect(new Set(demoData(today).people.map((p) => p.currency))).toEqual(new Set(["USD", "EUR"]));
  });
  it("has an A/B test: two active flows on the same segment", () => {
    const active = demoFlows().filter((f) => f.status === "active" && Object.keys(f.segment).length === 0);
    expect(active).toHaveLength(2);
  });
});

describe("demo customers look like real people", () => {
  it("never repeat a full name", () => {
    const d = demoData(today);
    expect(new Set(d.people.map((p) => p.name)).size).toBe(d.people.length);
  });
  it("put a believable 3 to 8% of active customers at risk, in a mix of reasons", () => {
    const d = demoData(today);
    const since60 = today.getTime() - 60 * 86_400_000;
    const open = new Map<number, number>();
    for (const p of d.payments) if (p.status === "open") open.set(p.person, (open.get(p.person) ?? 0) + 1);
    const last = new Map<number, { at: Date; outcome: string | null; offerKind: string | null }>();
    const down = new Map<number, Date>();
    for (const s of [...d.sessions].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())) {
      if (s.startedAt.getTime() < since60 - 30 * 86_400_000) continue;
      last.set(s.person, { at: s.startedAt, outcome: s.outcome, offerKind: s.offerKind });
      if (s.outcome === "saved" && s.offerKind === "switch_plan") down.set(s.person, s.startedAt);
    }
    const active = d.people.map((p, i) => ({ p, i })).filter(({ p }) => p.status !== "canceled");
    const scored = active.map(({ p, i }) =>
      riskScore(
        { status: p.status, customerSince: p.customerSince, openFailedPayments: open.get(i) ?? 0, cardExpMonth: p.cardExpMonth, cardExpYear: p.cardExpYear, pauseResumesAt: p.pauseResumesAt, discountEndsAt: p.discountEndsAt, lastAttempt: last.get(i) ?? null, downgradedAt: down.get(i) ?? p.downgradedAt ?? null },
        today,
      ),
    );
    const atRisk = scored.filter((r) => r.score >= AT_RISK);
    expect(atRisk.length / active.length).toBeGreaterThan(0.03);
    expect(atRisk.length / active.length).toBeLessThan(0.08);
    expect(atRisk.some((r) => r.level === "high")).toBe(true);
    const patterns = new Set(atRisk.map((r) => r.reasons.map((x) => x.key).join("+")));
    expect(patterns.size).toBeGreaterThanOrEqual(6);
  });
});

describe("demo data has nothing in the future", () => {
  it("no session, failure or recovery after today", () => {
    const d = demoData(today);
    for (const s of d.sessions) expect(s.startedAt.getTime()).toBeLessThanOrEqual(today.getTime());
    for (const p of d.payments) {
      expect(p.failedAt.getTime()).toBeLessThanOrEqual(today.getTime());
      if (p.resolvedAt) expect(p.resolvedAt.getTime()).toBeLessThanOrEqual(today.getTime());
    }
  });
  it("nobody opens a cancel flow or fails a payment after they are gone", () => {
    const d = demoData(today);
    const end = new Map<number, number>();
    for (const s of d.sessions) if (s.outcome === "canceled") end.set(s.person, Math.min(end.get(s.person) ?? Infinity, s.startedAt.getTime()));
    for (const p of d.payments) if (p.status === "lost" && p.resolvedAt) end.set(p.person, Math.min(end.get(p.person) ?? Infinity, p.resolvedAt.getTime()));
    for (const s of d.sessions) expect(s.startedAt.getTime()).toBeLessThanOrEqual(end.get(s.person) ?? Infinity);
    for (const p of d.payments) expect(p.failedAt.getTime()).toBeLessThanOrEqual(end.get(p.person) ?? Infinity);
  });
});
