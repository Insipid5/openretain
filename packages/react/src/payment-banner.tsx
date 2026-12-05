import { useEffect, useState, type HTMLAttributes, type ReactNode } from "react";
import { normalSignature, originOf, type OpenRetainConfig } from "./embed";

/** What /api/banner says about a signed customer. */
export type PaymentStatus =
  | { failing: false }
  | { failing: true; invoice: string; amountCents: number; currency: string; amount: string; url: string };

/**
 * Asks your OpenRetain whether a signed customer has a failed payment that is still open. Answers { failing: false }
 * for an unsigned or wrongly signed id too, and when the request fails.
 */
export async function paymentStatus(config: OpenRetainConfig, target: { customer: string; hash: string }, fetchImpl: typeof fetch = fetch): Promise<PaymentStatus> {
  const origin = originOf(config.url);
  const q = new URLSearchParams({ w: config.workspace, c: target.customer, h: normalSignature(target.hash) });
  try {
    const res = await fetchImpl(`${origin}/api/banner?${q.toString()}`, { credentials: "omit" });
    if (!res.ok) return { failing: false };
    const s = (await res.json()) as PaymentStatus;
    // Only ever link to the update-card page of this OpenRetain.
    if (!s.failing || typeof s.url !== "string" || !s.url.startsWith(`${origin}/u/`)) return { failing: false };
    return s;
  } catch {
    return { failing: false };
  }
}

const dismissKey = (invoice: string) => `openretain-banner:${invoice}`;

export interface PaymentBannerProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** The address of your OpenRetain, e.g. https://retain.example.com */
  url: string;
  /** The workspace's public id, ws_… (Install page). */
  workspace: string;
  /** Stripe customer id, cus_… */
  customer: string;
  /** HMAC-SHA256 (hex) of the customer id with your embed secret, made on your server. */
  hash: string;
  /** The message; {amount} is replaced with the failed amount. */
  text?: string;
  /** The link's label (default "Update card"). */
  button?: ReactNode;
  /** Show a dismiss button (default true). A dismissed banner stays hidden for the browser session. */
  dismissible?: boolean;
  /** Render the banner yourself: called with the status and a dismiss function while a payment is failing. */
  children?: (status: Extract<PaymentStatus, { failing: true }>, dismiss: () => void) => ReactNode;
}

/**
 * A notice inside your app while the signed customer has a failed payment that is still open, with the same
 * update-card link as the recovery emails. Renders nothing otherwise, and no styles of its own (pass className or style).
 */
export function PaymentBanner({ url, workspace, customer, hash, text, button, dismissible = true, children, ...rest }: PaymentBannerProps) {
  const [status, setStatus] = useState<PaymentStatus | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let live = true;
    void paymentStatus({ url, workspace }, { customer, hash }).then((s) => {
      if (!live) return;
      let hidden = false;
      try {
        hidden = s.failing && sessionStorage.getItem(dismissKey(s.invoice)) !== null;
      } catch {
        // Storage blocked: the banner shows on every page.
      }
      setDismissed(hidden);
      setStatus(s);
    });
    return () => {
      live = false;
    };
  }, [url, workspace, customer, hash]);

  if (!status || !status.failing || dismissed) return null;
  const dismiss = () => {
    try {
      sessionStorage.setItem(dismissKey(status.invoice), "1");
    } catch {
      // Storage blocked: hidden until the next page load.
    }
    setDismissed(true);
  };
  if (children) return <>{children(status, dismiss)}</>;
  return (
    <div role="status" {...rest}>
      <span>{(text ?? "Your last payment of {amount} did not go through. Update your card to keep your subscription.").replace("{amount}", status.amount)}</span>{" "}
      <a href={status.url} target="_blank" rel="noopener">
        {button ?? "Update card"}
      </a>
      {dismissible && (
        <button type="button" aria-label="Dismiss" onClick={dismiss}>
          ×
        </button>
      )}
    </div>
  );
}
