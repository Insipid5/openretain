"use client";

import { useEffect, useState } from "react";
import { unstable_isUnrecognizedActionError } from "next/navigation";
import { restoreDraft, saveDraftForReload, watchFormSubmits } from "@/lib/form-draft";
import { isVersionSkewError, RELOAD_KEY, shouldReload } from "@/lib/version-skew";

watchFormSubmits();

/** A server action from an older (or newer) deployment, a chunk that is gone, or a router state mismatch. */
export function isSkew(err: unknown): boolean {
  try {
    if (unstable_isUnrecognizedActionError(err)) return true;
  } catch {
    /* not available: fall back to the message */
  }
  return isVersionSkewError(err);
}

/** True when this tab may reload for an update now (once a minute at most, so a lasting error cannot loop). */
function mayReload(): boolean {
  try {
    return shouldReload(Number(sessionStorage.getItem(RELOAD_KEY)) || null);
  } catch {
    return true;
  }
}

/** Keeps the submitted form's values (not secrets), notes the reload time and reloads. */
function reloadForUpdate(delayMs = 600): () => void {
  try {
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    /* storage blocked */
  }
  saveDraftForReload();
  const t = setTimeout(() => window.location.reload(), delayMs);
  return () => clearTimeout(t);
}

/**
 * Shown by the error boundaries. After an update, an open tab's server actions belong to the old
 * deployment: say so and reload once, keeping what was typed in the form.
 */
export function UpdateReload({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const skew = isSkew(error);
  // Decided once, on the client: reload unless this tab already reloaded for this in the last minute.
  const [reloading] = useState(() => skew && typeof window !== "undefined" && mayReload());
  useEffect(() => (reloading ? reloadForUpdate() : undefined), [reloading]);

  return (
    <div role="alert" data-update-reload={skew ? "skew" : "error"} style={{ maxWidth: 520, margin: "15vh auto", padding: 24, fontFamily: "system-ui, sans-serif", lineHeight: 1.5 }}>
      <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>{skew ? "The app was updated" : "Something went wrong"}</h1>
      <p style={{ margin: "0 0 16px" }}>
        {skew
          ? reloading
            ? "The app was updated — reloading. What you typed is filled in again; passwords and tokens have to be pasted again."
            : "The app was updated. Reload the page to continue; anything you typed in a form has to be sent again."
          : "This page could not be shown. Try again; if it keeps happening, the server log has the details."}
      </p>
      <button
        type="button"
        onClick={() => {
          if (!skew) return reset();
          saveDraftForReload();
          window.location.reload();
        }}
        style={{ padding: "8px 14px", borderRadius: 8, border: "1px solid currentColor", background: "transparent", cursor: "pointer" }}
      >
        {skew ? "Reload now" : "Try again"}
      </button>
    </div>
  );
}

/**
 * Errors from server actions called in event handlers never reach an error boundary. This catches
 * the version-skew ones anywhere on the page, shows a banner and reloads once. After the reload it
 * fills the submitted form in again and asks for any secret that could not be kept.
 */
export function SkewListener() {
  const [show, setShow] = useState(false);
  const [secrets, setSecrets] = useState<string[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    void restoreDraft().then((r) => {
      if (!cancelled && r && r.secrets.length) setSecrets(r.secrets);
    });
    const onError = (reason: unknown) => {
      if (!isSkew(reason)) return;
      setShow(true);
      if (mayReload()) reloadForUpdate();
    };
    const rejection = (e: PromiseRejectionEvent) => onError(e.reason);
    const error = (e: ErrorEvent) => onError(e.error ?? e.message);
    window.addEventListener("unhandledrejection", rejection);
    window.addEventListener("error", error);
    return () => {
      cancelled = true;
      window.removeEventListener("unhandledrejection", rejection);
      window.removeEventListener("error", error);
    };
  }, []);
  if (show) {
    return (
      <div role="status" data-update-reload="banner" className="banner">
        The app was updated — reloading.
      </div>
    );
  }
  if (secrets) {
    return (
      <div
        role="alert"
        data-update-reload="paste-again"
        className="banner"
      >
        The app was updated before your form was saved. Nothing was saved: please paste the {secrets.join(", ")} again and send the form.{" "}
        <button type="button" onClick={() => setSecrets(null)} style={{ marginLeft: 8, background: "transparent", color: "inherit", border: "1px solid currentColor", borderRadius: 6, padding: "2px 8px", cursor: "pointer" }}>
          OK
        </button>
      </div>
    );
  }
  return null;
}
