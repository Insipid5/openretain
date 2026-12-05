/**
 * Signature component slots. A theme registers any subset in src/themes/slots.ts; missing slots fall back
 * to Stamp's. Props are plain data computed on the server, so a slot is free to draw it as a paper slip,
 * a buoy card or a monitor.
 */
import type { ComponentType, ReactNode } from "react";

export interface KpiItem {
  label: string;
  /** Shorter label used below 640 px. */
  short?: string;
  value: string;
  /** Full value when `value` is abbreviated ($287.4K): shown on hover. */
  title?: string;
  /** Change vs the previous period: relative ("pct") or in percentage points ("pts", for rates). */
  delta?: number | null;
  deltaKind?: "pct" | "pts";
  goodWhen?: "up" | "down" | "neutral";
  /** "vs previous 30 days". */
  vs?: string;
  hint?: ReactNode;
  sub?: ReactNode;
  testId?: string;
}

export interface OverviewHeroProps {
  workspace: string;
  /** YYYY-MM-DD, inclusive. */
  from: string;
  to: string;
  days: number;
  currency: string;
  /** "previous 30 days". */
  previousLabel: string;
  attempts: number;
  saved: number;
  canceled: number;
  abandoned: number;
  savedMrr: string;
  lostMrr: string;
  recovered: number;
  recoveredAmount: string;
  atRisk: string;
  openPayments: number;
  saveRate: number | null;
  /** Save rate change vs the previous period, in points (0.032 = +3.2 pts). */
  saveRateDelta: number | null;
  topReasons: { label: string; count: number; share: number }[];
  /** Per day (or week, for long ranges), oldest first. */
  daily: { day: string; saved: number; canceled: number; recovered: number }[];
}

/**
 * "Why churn changed": net churn (MRR lost − MRR saved) before and now, in lines that add up. Each line's
 * effect is on MRR kept, so a line that cost MRR is negative. Strings are formatted.
 */
export interface WhyReceiptProps {
  workspace: string;
  /** This period and the previous one, YYYY-MM-DD inclusive. */
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  lines: { key: string; group: "saved" | "lost"; label: string; before: string; now: string; effect: string; effectCents: number }[];
  /** Net churn, previous period and this one. */
  before: string;
  now: string;
  /** Total effect on MRR kept ("+$1,204" / "−$6,536"), and its absolute value ("$6,536"). */
  change: string;
  changeAbs: string;
  changeCents: number;
  /** Sum of the lines that kept MRR ("+$2,100") and of those that cost it ("−$8,636"). */
  kept: string;
  cost: string;
}

/** Which auth page the LoginFrame holds (Stamp prints it as the form number: OR-1 sign in, OR-2 join, OR-3 verify). */
export type LoginFormKind = "sign-in" | "join" | "verify";

export interface Slots {
  /** Logo mark beside the product name. */
  Mark: ComponentType<{ className?: string }>;
  /** Overview: the summary of the range (Stamp: the retention slip). */
  OverviewHero: ComponentType<OverviewHeroProps>;
  /** /why: the receipt of what moved churn (Stamp: a typed slip that adds up). */
  WhyReceipt: ComponentType<WhyReceiptProps>;
  /** Row of headline figures (Stamp: ticket stubs). */
  KpiGrid: ComponentType<{ items: KpiItem[]; className?: string; columns?: 2 | 3 | 4 }>;
  /** /login, /login/verify, /invite: frame around the form, including the page's h1. */
  LoginFrame: ComponentType<{ title: string; children: ReactNode; form?: LoginFormKind }>;
  /** Decoration inside the customer's cancel card (Stamp: perforated form edge). */
  FlowAccent: ComponentType;
  /** Shown when a customer accepts an offer (Stamp: a KEPT stamp). */
  KeptMark: ComponentType;
}
