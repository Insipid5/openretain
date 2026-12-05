import { KILL_SWITCHES, type KillSwitch, type SafetySettings } from "@/db/schema";

/*
 * Shadow mode and kill switches: what each workspace's Safety page says, overridden by the environment for the whole
 * install (OPENRETAIN_SHADOW_MODE=true, OPENRETAIN_KILL=cancel_offers,recovery_emails,... or all). The environment can
 * only turn things OFF (or shadow mode ON), never back on, so it is the emergency brake in docs/operations.md.
 */

/** The environment's names for the switches (snake_case). */
export const KILL_ENV_NAMES: Record<KillSwitch, string> = {
  cancelFlow: "cancel_flow",
  cancelOffers: "cancel_offers",
  recoveryEmails: "recovery_emails",
  paymentBanner: "payment_banner",
  lifecycleEmails: "lifecycle_emails",
};

export const KILL_LABELS: Record<KillSwitch, { label: string; effect: string }> = {
  cancelFlow: { label: "Cancel flow", effect: "Cancel links and the embed send customers straight to the fallback URL (or a page with your support email)." },
  cancelOffers: { label: "Save offers", effect: "The survey still runs; nobody is shown an offer, and an offer already on screen can no longer be accepted." },
  recoveryEmails: { label: "Recovery emails", effect: "No failed-payment emails; Stripe's own retries continue." },
  paymentBanner: { label: "Payment banner", effect: "The in-app payment banner answers \"no failed payment\" for everyone." },
  lifecycleEmails: { label: "Lifecycle emails", effect: "No card-expiry, pause-ending or win-back emails." },
};

export interface Safety {
  shadow: boolean;
  /** true: the feature is off. */
  off: Record<KillSwitch, boolean>;
  fallbackUrl: string | null;
  /** What the environment forces (shown on the Safety page, where those switches cannot be changed). */
  env: { shadow: boolean; off: KillSwitch[] };
}

const truthy = (v: string | undefined) => v === "1" || v?.toLowerCase() === "true";

/** The switches OPENRETAIN_KILL names ("all" names every one). Unknown names are ignored. */
export function envKills(e: Record<string, string | undefined> = process.env): KillSwitch[] {
  const names = (e.OPENRETAIN_KILL ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  if (names.includes("all")) return [...KILL_SWITCHES];
  return KILL_SWITCHES.filter((k) => names.includes(KILL_ENV_NAMES[k]));
}

export function safetyOf(settings: { safety: SafetySettings | null } | null | undefined, e: Record<string, string | undefined> = process.env): Safety {
  const s = settings?.safety ?? {};
  const envShadow = truthy(e.OPENRETAIN_SHADOW_MODE);
  const kills = envKills(e);
  const off = Object.fromEntries(KILL_SWITCHES.map((k) => [k, Boolean(s.off?.[k]) || kills.includes(k)])) as Record<KillSwitch, boolean>;
  return { shadow: Boolean(s.shadowMode) || envShadow, off, fallbackUrl: s.fallbackUrl || null, env: { shadow: envShadow, off: kills } };
}
