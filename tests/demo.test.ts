import { describe, expect, it } from "vitest";
import { DEMO_CUSTOMERS, DEMO_DAYS, demoData, demoFlows } from "@/lib/demo/seed";
import { ADAPTIVE } from "@/db/schema";

const today = new Date("2026-12-04T12:00:00Z");

describe("demo data", () => {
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
  it("has adaptive answers whose sampler favours the offer that is taken more often", () => {
    const flow = demoFlows()[0]!;
    const price = flow.reasons.find((r) => r.id === "price")!;
    expect(price.offerId).toBe(ADAPTIVE);
    expect(price.candidates).toEqual(["discount", "d15"]);
    const shown = (id: string) => demoData(today).sessions.filter((s) => s.flow === 0 && s.reasonId === "price" && s.offerId === id).length;
    expect(shown("discount")).toBeGreaterThan(shown("d15"));
    expect(shown("d15")).toBeGreaterThan(0);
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
