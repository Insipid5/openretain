import { useCallback, useEffect, useRef, useState } from "react";
import { cancelFlowUrl, loadEmbed, navigation, onOutcome, type CancelTarget, type OpenRetainConfig, type Outcome } from "./embed";

export interface UseOpenRetainOptions extends OpenRetainConfig {
  /** Called when the modal closes, with how the flow ended. */
  onClose?: (outcome: Outcome) => void;
  /** Load the embed script when the component mounts (default), or on the first open(). */
  preload?: boolean;
  /**
   * When the embed cannot load: go to the hosted cancel page instead (default), or only report the error.
   * Turn it off if you show your own message from `error`.
   */
  fallbackToPage?: boolean;
  /**
   * Where the customer cancels when OpenRetain does not answer: your Stripe customer portal link or your own cancel
   * page. Used when the embed script does not load within `timeoutMs`, and when the cancel page in the modal does not
   * report that it loaded within `timeoutMs`. Without it, a failed load goes to the hosted cancel page (fallbackToPage).
   */
  fallbackUrl?: string;
  /** How long to wait for the embed script and then for the cancel page, in ms (default 4000). */
  timeoutMs?: number;
}

export interface OpenRetain {
  /** Opens the cancel flow in a modal, loading the embed first if needed. */
  open: (target: CancelTarget) => Promise<void>;
  /** Closes the modal, if one is open. */
  close: () => void;
  /** The embed script has loaded. */
  ready: boolean;
  /** open() was called and the modal is not shown yet. */
  opening: boolean;
  /** How the last flow ended, or null before the first one. */
  outcome: Outcome | null;
  /** Why the embed could not load, if it could not. */
  error: Error | null;
}

/**
 * The OpenRetain cancel flow from React. Loads the embed script once per page, opens the flow for a customer and
 * reports how it ended:
 *
 *   const { open, outcome } = useOpenRetain({ url: "https://retain.example.com", workspace: "ws_…", onClose: refetch });
 *   <button onClick={() => open({ customer, hash })}>Cancel subscription</button>
 */
export function useOpenRetain(options: UseOpenRetainOptions): OpenRetain {
  const { url, workspace, preload = true, fallbackToPage = true, fallbackUrl, timeoutMs = 4000 } = options;
  const [ready, setReady] = useState(false);
  const [opening, setOpening] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const onClose = useRef(options.onClose);
  useEffect(() => {
    onClose.current = options.onClose;
  });

  useEffect(
    () =>
      onOutcome((o) => {
        setOutcome(o);
        onClose.current?.(o);
      }),
    [],
  );

  useEffect(() => {
    if (!preload) return;
    let live = true;
    loadEmbed({ url, workspace }).then(
      () => live && setReady(true),
      (err: Error) => live && setError(err),
    );
    return () => {
      live = false;
    };
  }, [url, workspace, preload]);

  const open = useCallback(
    async (target: CancelTarget) => {
      const page = cancelFlowUrl({ url, workspace }, target); // validates before anything loads
      setOpening(true);
      try {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`OpenRetain: the embed script did not load within ${timeoutMs} ms.`)), timeoutMs);
        });
        const api = await Promise.race([loadEmbed({ url, workspace }), late]).finally(() => clearTimeout(timer));
        setReady(true);
        setError(null);
        api.open({ customer: target.customer, hash: target.hash, subscription: target.subscription ?? null, locale: target.locale ?? null, fallback: fallbackUrl ?? null, timeout: timeoutMs });
      } catch (err) {
        setError(err instanceof Error ? err : new Error(String(err)));
        // OpenRetain is unreachable: the fallback (your portal) first; the hosted page is OpenRetain too.
        if (fallbackUrl) navigation.go(fallbackUrl);
        else if (fallbackToPage) navigation.go(page);
      } finally {
        setOpening(false);
      }
    },
    [url, workspace, fallbackToPage, fallbackUrl, timeoutMs],
  );

  const close = useCallback(() => window.OpenRetain?.close("close"), []);

  return { open, close, ready, opening, outcome, error };
}
