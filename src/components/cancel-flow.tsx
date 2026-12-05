"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import { acceptAction, answerAction, cancelAction, type FlowState } from "@/app/flow/actions";
import type { FlowTexts, Offer } from "@/db/schema";

interface Props {
  sessionId: string;
  brandName: string;
  texts: FlowTexts;
  reasons: { id: string; label: string; followUp: boolean }[];
  oneClickCancel: boolean;
  poweredBy: boolean;
  preview: boolean;
  expired: boolean;
  finished: "saved" | "canceled" | null;
  supportEmail: string | null;
  /** Theme decoration inside the card (server-rendered slot). */
  accent?: ReactNode;
  /** Theme mark shown after a save (Stamp: a KEPT stamp). */
  kept?: ReactNode;
  /** The subscription's price, when known, so an offer can show what it costs ("$99.00 → $69.30 a month"). */
  price?: { mrrCents: number; currency: string; interval: "month" | "year" } | null;
}

const fmt = (cents: number, currency: string) => {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const inMonths = (months: number) => {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

/** What the offer costs or changes, in one line; null when the plan price is unknown or nothing changes. */
function offerPrice(offer: Offer, price: Props["price"]): ReactNode {
  if (offer.kind === "pause" && offer.pauseMonths) return <>No charges until {inMonths(offer.pauseMonths)}</>;
  if (offer.kind === "extend_trial" && offer.trialDays) return <>{plural(offer.trialDays, "more day")}, free</>;
  if (offer.kind !== "discount" || !offer.percentOff || !price || price.mrrCents <= 0) return null;
  const full = price.interval === "year" ? price.mrrCents * 12 : price.mrrCents;
  const off = Math.round(full * (1 - offer.percentOff / 100));
  const per = price.interval === "year" ? "a year" : "a month";
  const months = offer.durationMonths ?? 1;
  return (
    <>
      <s>{fmt(full, price.currency)}</s> <strong>{fmt(off, price.currency)}</strong> {per}
      {price.interval === "month" ? ` for ${plural(months, "month")}` : null}
    </>
  );
}

/** What was applied, for the end screen after a save. */
function savedDetail(offer: Offer | null, price: Props["price"]): ReactNode {
  if (!offer) return null;
  if (offer.kind === "discount" && offer.percentOff) {
    const months = offer.durationMonths ?? 1;
    const head = `${offer.percentOff}% off for ${plural(months, "month")}`;
    if (!price || price.mrrCents <= 0) return head;
    const full = price.interval === "year" ? price.mrrCents * 12 : price.mrrCents;
    const off = Math.round(full * (1 - offer.percentOff / 100));
    return (
      <>
        {head} · <strong>{fmt(off, price.currency)}</strong> {price.interval === "year" ? "a year" : "a month"} instead of {fmt(full, price.currency)}
      </>
    );
  }
  if (offer.kind === "pause" && offer.pauseMonths) return <>Paused for {plural(offer.pauseMonths, "month")}. Billing starts again on {inMonths(offer.pauseMonths)}.</>;
  if (offer.kind === "switch_plan") return <>You are now on {offer.priceLabel || "the new plan"}.</>;
  if (offer.kind === "extend_trial" && offer.trialDays) return <>{plural(offer.trialDays, "more day")} added to your trial.</>;
  return null;
}

/** A long one-paragraph message reads as title + body: the first sentence is the headline. */
/** The second sentence of the default "cancelled" message, which the real end date can replace. */
const GENERIC_END = "It stays active until the end of the billing period.";
const fmtEnd = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function splitMessage(text: string): [string, string | null] {
  const m = /^(.{8,80}?[.!?])\s+(.+)$/s.exec(text.trim());
  return m && text.length > 48 ? [m[1]!, m[2]!] : [text, null];
}

const STEPS: { id: Step; label: string }[] = [
  { id: "survey", label: "Reason" },
  { id: "offer", label: "Offer" },
  { id: "confirm", label: "Confirm" },
];

function Progress({ step, hasSurvey }: { step: Step; hasSurvey: boolean }) {
  const steps = hasSurvey ? STEPS : STEPS.slice(2);
  const at = steps.findIndex((s) => s.id === step);
  if (at < 0 || steps.length < 2) return null;
  return (
    <ol className="flow-progress" aria-label={`Step ${at + 1} of ${steps.length}`}>
      {steps.map((s, i) => (
        <li key={s.id} data-state={i < at ? "done" : i === at ? "current" : "next"} aria-current={i === at ? "step" : undefined}>
          {s.label}
        </li>
      ))}
    </ol>
  );
}

type Step = "survey" | "offer" | "confirm" | "saved" | "canceled";

/** Tells the page that embedded the flow what happened (embed.js listens and closes the modal). "ready": the page loaded (stops the embed's fallback timer). */
function tellParent(event: "saved" | "canceled" | "close" | "ready") {
  if (typeof window !== "undefined" && window.parent !== window) window.parent.postMessage({ source: "openretain", event }, "*");
}

export function CancelFlow(p: Props) {
  const [step, setStep] = useState<Step>(p.finished ?? (p.reasons.length ? "survey" : "confirm"));
  const [reason, setReason] = useState<string>("");
  const [feedback, setFeedback] = useState("");
  const [offer, setOffer] = useState<Offer | null>(null);
  const [error, setError] = useState<string | null>(p.expired ? "This cancel link has expired. Open it again from your account page." : null);
  const [contactUrl, setContactUrl] = useState<string | undefined>();
  const [endsAt, setEndsAt] = useState<string | undefined>();
  const [handoff, setHandoff] = useState<FlowState["handoff"]>();
  const [pending, start] = useTransition();
  const t = p.texts;
  const picked = p.reasons.find((r) => r.id === reason);
  useEffect(() => tellParent("ready"), []);

  const run = (fn: () => Promise<FlowState>, then: (s: FlowState) => void) =>
    start(async () => {
      setError(null);
      const s = await fn();
      if (s.error) setError(s.error);
      else then(s);
    });

  const submitSurvey = () =>
    run(
      () => answerAction(p.sessionId, reason, feedback),
      (s) => {
        setOffer(s.offer ?? null);
        setStep(s.offer ? "offer" : "confirm");
      },
    );
  const accept = () =>
    run(
      () => acceptAction(p.sessionId),
      (s) => {
        setContactUrl(s.contactUrl);
        setStep("saved");
        tellParent("saved");
      },
    );
  const cancel = () =>
    run(
      () => cancelAction(p.sessionId),
      (s) => {
        setEndsAt(s.endsAt);
        setStep("canceled");
        // Shadow mode: nothing was cancelled yet, so the page that embeds the flow is not told "canceled".
        if (s.handoff) setHandoff(s.handoff);
        else tellParent("canceled");
      },
    );

  const close = () => {
    tellParent("close");
    if (window.parent === window) history.back();
  };
  /** The end screens' Done: closes the modal (the embed then reports how the flow ended). */
  const done = () => {
    tellParent("close");
    if (window.parent === window && history.length > 1) history.back();
  };

  const cancelLink =
    p.oneClickCancel && (step === "survey" || step === "offer") ? (
      <button type="button" className="flow-skip" onClick={() => setStep("confirm")} disabled={pending || p.expired}>
        {t.cancelButton} →
      </button>
    ) : null;

  return (
    <section className="flow-card" aria-live="polite" data-step={step}>
      {p.accent}
      <header className="flow-head">
        <span className="flow-brand">
          <span className="flow-brand-dot" aria-hidden>
            {p.brandName.trim().slice(0, 1).toUpperCase() || "·"}
          </span>
          {p.brandName}
        </span>
        {p.preview ? (
          <span className="flow-badge" data-testid="preview-badge">
            Preview: nothing is charged or cancelled
          </span>
        ) : null}
        {step !== "saved" && step !== "canceled" ? (
          <button type="button" className="flow-x" aria-label="Close" onClick={close}>
            ×
          </button>
        ) : null}
      </header>

      <Progress step={step} hasSurvey={p.reasons.length > 0} />

      {step === "survey" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitSurvey();
          }}
        >
          <h1>{t.title}</h1>
          <fieldset className="flow-reasons" disabled={pending || p.expired}>
            <legend>{t.question}</legend>
            {p.reasons.map((r) => (
              <label key={r.id} className="flow-reason" data-checked={reason === r.id}>
                <input type="radio" name="reason" value={r.id} checked={reason === r.id} onChange={() => setReason(r.id)} />
                {r.label}
              </label>
            ))}
          </fieldset>
          {picked?.followUp ? (
            <label className="flow-follow">
              {t.followUpLabel}
              <textarea rows={3} className="min-h-[calc(3lh+16px)]" maxLength={2000} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
            </label>
          ) : null}
          <div className="flow-actions">
            <button type="button" className="flow-btn flow-btn-quiet" onClick={close} disabled={pending}>
              {t.keepButton}
            </button>
            <button type="submit" className="flow-btn flow-btn-primary" disabled={!reason || pending || p.expired}>
              {pending ? "…" : "Continue"}
            </button>
          </div>
          {cancelLink}
        </form>
      )}

      {step === "offer" && offer && (
        <div>
          <div className="flow-offer">
            <p className="flow-eyebrow">An offer before you go</p>
            <h1>{offer.title}</h1>
            <p className="flow-body">{offer.body}</p>
            {offerPrice(offer, p.price) ? <p className="flow-price">{offerPrice(offer, p.price)}</p> : null}
          </div>
          <div className="flow-actions">
            <button type="button" className="flow-btn flow-btn-quiet" onClick={() => setStep("confirm")} disabled={pending}>
              No thanks
            </button>
            <button type="button" className="flow-btn flow-btn-primary" onClick={accept} disabled={pending} data-testid="accept-offer">
              {pending ? "…" : offer.kind === "contact" ? "Yes, let's talk" : "Accept offer"}
            </button>
          </div>
          {cancelLink}
        </div>
      )}

      {step === "confirm" && (
        <div>
          <h1>{t.cancelButton}?</h1>
          <p className="flow-body">Your subscription stays active until the end of the current billing period. You can come back any time.</p>
          <div className="flow-actions">
            <button type="button" className="flow-btn flow-btn-quiet" onClick={close} disabled={pending}>
              {t.keepButton}
            </button>
            <button type="button" className="flow-btn flow-btn-danger" onClick={cancel} disabled={pending || p.expired} data-testid="confirm-cancel">
              {pending ? "…" : t.cancelButton}
            </button>
          </div>
        </div>
      )}

      {step === "saved" && (
        <div className="flow-done">
          {p.kept ?? <span className="flow-kept">Kept</span>}
          <h1>{splitMessage(t.savedMessage)[0]}</h1>
          {splitMessage(t.savedMessage)[1] ? <p className="flow-body">{splitMessage(t.savedMessage)[1]}</p> : null}
          {savedDetail(offer, p.price) ? (
            <p className="flow-applied" data-testid="saved-detail">
              {savedDetail(offer, p.price)}
            </p>
          ) : null}
          <div className="flow-actions flow-actions-center">
            {contactUrl ? (
              <>
                <button type="button" className="flow-btn flow-btn-quiet" onClick={done}>
                  Done
                </button>
                <a className="flow-btn flow-btn-primary" href={contactUrl} target="_blank" rel="noopener noreferrer">
                  Book the call
                </a>
              </>
            ) : (
              <button type="button" className="flow-btn flow-btn-primary" onClick={done}>
                Done
              </button>
            )}
          </div>
        </div>
      )}

      {step === "canceled" && handoff && (
        <div className="flow-done" data-testid="cancel-handoff">
          <h1>One more step</h1>
          <p className="flow-body">
            {handoff.url ? "Finish cancelling on the billing page. It takes a moment." : `To finish cancelling, write to ${handoff.supportEmail ?? "our support team"} and we will take care of it.`}
          </p>
          <div className="flow-actions flow-actions-center">
            {handoff.url ? (
              <a className="flow-btn flow-btn-primary" href={handoff.url} target="_top" rel="noopener">
                Continue to the billing page
              </a>
            ) : handoff.supportEmail ? (
              <a className="flow-btn flow-btn-primary" href={`mailto:${handoff.supportEmail}`}>
                Email {handoff.supportEmail}
              </a>
            ) : null}
          </div>
        </div>
      )}

      {step === "canceled" && !handoff && (
        <div className="flow-done">
          <h1>{splitMessage(t.canceledMessage)[0]}</h1>
          {endsAt && splitMessage(t.canceledMessage)[1] === GENERIC_END ? (
            // The default sentence with the real date in it, instead of the sentence and the date again below.
            <p className="flow-body" data-testid="ends-at">
              It stays active until <strong>{fmtEnd(endsAt)}</strong>.
            </p>
          ) : (
            <>
              {splitMessage(t.canceledMessage)[1] ? <p className="flow-body">{splitMessage(t.canceledMessage)[1]}</p> : null}
              {endsAt ? (
                <p className="flow-price" data-testid="ends-at">
                  Active until <strong>{fmtEnd(endsAt)}</strong>
                </p>
              ) : null}
            </>
          )}
          {p.supportEmail ? (
            <p className="flow-note">
              Questions? <a href={`mailto:${p.supportEmail}`}>{p.supportEmail}</a>
            </p>
          ) : null}
          <div className="flow-actions flow-actions-center">
            <button type="button" className="flow-btn flow-btn-primary" onClick={done}>
              Done
            </button>
          </div>
        </div>
      )}

      {error ? (
        <p role="alert" className="flow-error">
          {error}
        </p>
      ) : null}
      {p.poweredBy ? (
        <footer className="flow-foot">
          <a href="https://github.com/Insipid5/openretain" target="_blank" rel="noopener noreferrer">
            Cancel flow by OpenRetain
          </a>
        </footer>
      ) : null}
    </section>
  );
}
