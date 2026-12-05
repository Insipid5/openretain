"use server";

import type { Offer } from "@/db/schema";
import { RateLimiter } from "@/lib/rate-limit";
import { acceptOffer, answer, cancelHandoff, confirmCancel, FlowError } from "@/lib/retention/service";

/*
 * The customer-facing cancel flow. No login: the random session id (24 bytes, from a signed start link)
 * is the credential, a session can finish once, and it expires after 2 hours. Errors shown to the customer
 * are plain sentences; Stripe errors are logged for the admin and replaced by a generic message.
 */

export interface FlowState {
  error?: string;
  offer?: Offer | null;
  done?: "saved" | "canceled";
  /** When a cancelled subscription ends (ISO date). */
  endsAt?: string;
  contactUrl?: string;
  /** Shadow mode: OpenRetain did not cancel; the customer finishes here (the fallback URL), or writes to support. */
  handoff?: { url: string | null; supportEmail: string | null };
}

const limiter = new RateLimiter(20);

async function guard<T extends FlowState>(sessionId: string, fn: () => Promise<T>): Promise<FlowState> {
  if (!limiter.take(sessionId).ok) return { error: "Too many tries. Wait a minute and try again." };
  try {
    return await fn();
  } catch (err) {
    if (err instanceof FlowError) return { error: err.message };
    console.error(`[flow] ${sessionId.slice(0, 6)}…: ${err instanceof Error ? err.message : err}`);
    return { error: "Something went wrong on our side. Please try again, or contact support." };
  }
}

export async function answerAction(sessionId: string, reasonId: string, feedback: string): Promise<FlowState> {
  return guard(sessionId, async () => ({ offer: await answer(String(sessionId), String(reasonId), String(feedback ?? "")) }));
}

export async function acceptAction(sessionId: string): Promise<FlowState> {
  return guard(sessionId, async () => ({ done: "saved" as const, ...(await acceptOffer(String(sessionId))) }));
}

export async function cancelAction(sessionId: string): Promise<FlowState> {
  return guard(sessionId, async () => {
    const endsAt = await confirmCancel(String(sessionId));
    const handoff = await cancelHandoff(String(sessionId));
    return { done: "canceled" as const, ...(endsAt ? { endsAt: endsAt.toISOString() } : {}), ...(handoff ? { handoff } : {}) };
  });
}
