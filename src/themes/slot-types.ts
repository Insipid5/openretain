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

export interface Slots {
  /** Logo mark beside the product name. */
  Mark: ComponentType<{ className?: string }>;
  /** Overview: the summary of the range (Stamp: the retention slip). */
  OverviewHero: ComponentType<OverviewHeroProps>;
  /** Row of headline figures (Stamp: ticket stubs). */
  KpiGrid: ComponentType<{ items: KpiItem[]; className?: string; columns?: 2 | 3 | 4 }>;
  /** /login, /login/verify, /invite: frame around the form, including the page's h1. */
  LoginFrame: ComponentType<{ title: string; children: ReactNode }>;
  /** Decoration inside the customer's cancel card (Stamp: perforated form edge). */
  FlowAccent: ComponentType;
  /** Shown when a customer accepts an offer (Stamp: a KEPT stamp). */
  KeptMark: ComponentType;
}
