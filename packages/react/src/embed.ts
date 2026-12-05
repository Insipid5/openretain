/*
 * Talks to the OpenRetain embed script (GET <your OpenRetain>/embed.js). The script adds window.OpenRetain with open()
 * and close(), shows the cancel flow in a modal iframe and, when the modal closes, fires a window "openretain"
 * CustomEvent whose detail says how the flow ended. Nothing here runs during server rendering.
 */

/** How the cancel flow ended: the customer took an offer, cancelled, or closed it without deciding. */
export type Outcome = "saved" | "canceled" | "close";

/** Which customer the flow is for. `hash` is the HMAC your server makes (see `@openretain/react/server`). */
export interface CancelTarget {
  /** Stripe customer id, cus_… */
  customer: string;
  /** A link token from signLinkToken (recommended), or the legacy HMAC-SHA256 hex of the customer id; made on your server. */
  hash: string;
  /** Stripe subscription id (sub_…) when the customer has more than one. */
  subscription?: string;
  /** Language of the flow (en, de, fr, …); the browser's language when left out. */
  locale?: string;
}

/** Where your OpenRetain runs and which workspace the button belongs to. */
export interface OpenRetainConfig {
  /** The address of your OpenRetain, e.g. https://retain.example.com */
  url: string;
  /** The workspace's public id, ws_… (Install page). */
  workspace: string;
}

interface EmbedApi {
  open(o: { customer: string; hash: string; subscription?: string | null; locale?: string | null; fallback?: string | null; timeout?: number | null }): void;
  close(evt?: string): void;
}

declare global {
  interface Window {
    OpenRetain?: EmbedApi;
  }
}

/** Leaves the page (a seam so tests can watch where a fallback goes; jsdom cannot navigate). */
export const navigation = {
  go(url: string) {
    window.location.assign(url);
  },
};

const OUTCOMES: readonly string[] = ["saved", "canceled", "close"];

/** The origin of an OpenRetain address; throws on anything but http(s). */
export function originOf(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`OpenRetain: url must be the address of your OpenRetain, like https://retain.example.com (got "${url}")`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error(`OpenRetain: url must start with https:// (got "${url}")`);
  return u.origin;
}

/** A link token (t1.<claims>.<signature>) or a legacy 64-character hex hash. */
export function isSignature(hash: string | undefined | null): boolean {
  return /^[a-f0-9]{64}$/i.test(hash ?? "") || /^t1\.[A-Za-z0-9_-]{10,600}\.[A-Za-z0-9_-]{43}$/.test(hash ?? "");
}

/** Hex hashes are case-insensitive (sent lower-case); a token is sent as it is. */
export const normalSignature = (hash: string) => (/^[a-f0-9]{64}$/i.test(hash) ? hash.toLowerCase() : hash);

function check(config: OpenRetainConfig, target?: CancelTarget) {
  if (!/^ws_[A-Za-z0-9_-]+$/.test(config.workspace ?? "")) throw new Error(`OpenRetain: workspace must be the public id from the Install page, ws_… (got "${config.workspace}")`);
  if (target) {
    if (!/^cus_[A-Za-z0-9]+$/.test(target.customer ?? "")) throw new Error(`OpenRetain: customer must be a Stripe customer id, cus_… (got "${target.customer}")`);
    if (!isSignature(target.hash)) throw new Error("OpenRetain: hash must be a link token (t1.…, signLinkToken) or the 64-character hex HMAC of the customer id, made on your server.");
  }
}

/**
 * The hosted cancel page for one customer: the same flow as the modal, as a full page. Works without JavaScript, so it
 * is also the fallback when the embed cannot load (a strict Content-Security-Policy, an ad blocker).
 */
export function cancelFlowUrl(config: OpenRetainConfig, target: CancelTarget): string {
  check(config, target);
  const q = new URLSearchParams({ w: config.workspace, c: target.customer, h: normalSignature(target.hash) });
  if (target.subscription) q.set("s", target.subscription);
  if (target.locale) q.set("locale", target.locale);
  return `${originOf(config.url)}/flow/start?${q.toString()}`;
}

const loading = new Map<string, Promise<EmbedApi>>();

/**
 * Adds the embed script once per page and resolves with window.OpenRetain. Calls with the same address share one
 * script; a failed load is forgotten so the next call tries again.
 */
export function loadEmbed(config: OpenRetainConfig): Promise<EmbedApi> {
  if (typeof window === "undefined") return Promise.reject(new Error("OpenRetain: the embed runs in the browser only."));
  check(config);
  const src = `${originOf(config.url)}/embed.js`;
  if (window.OpenRetain) return Promise.resolve(window.OpenRetain);
  const pending = loading.get(src);
  if (pending) return pending;
  const p = new Promise<EmbedApi>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.setAttribute("data-workspace", config.workspace);
    s.addEventListener("load", () => (window.OpenRetain ? resolve(window.OpenRetain) : reject(new Error(`OpenRetain: ${src} loaded but did not start.`))));
    s.addEventListener("error", () => reject(new Error(`OpenRetain: could not load ${src}. Check the url, and that your Content-Security-Policy allows it.`)));
    document.head.appendChild(s);
  });
  loading.set(src, p);
  // Once loaded, window.OpenRetain answers; a failed script is removed so the next call adds a fresh one.
  p.then(
    () => loading.delete(src),
    () => {
      loading.delete(src);
      document.querySelector(`script[src="${src}"]`)?.remove();
    },
  );
  return p;
}

/** Calls `fn` with each outcome the embed reports; returns the unsubscribe function. */
export function onOutcome(fn: (outcome: Outcome) => void): () => void {
  const listener = (e: Event) => {
    const d = (e as CustomEvent<unknown>).detail;
    if (typeof d === "string" && OUTCOMES.includes(d)) fn(d as Outcome);
  };
  window.addEventListener("openretain", listener);
  return () => window.removeEventListener("openretain", listener);
}
