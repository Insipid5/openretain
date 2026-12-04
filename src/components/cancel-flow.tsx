"use client";

import { useState, useTransition, type ReactNode } from "react";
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
}

type Step = "survey" | "offer" | "confirm" | "saved" | "canceled";

/** Tells the page that embedded the flow what happened (embed.js listens and closes the modal). */
function tellParent(event: "saved" | "canceled" | "close") {
  if (typeof window !== "undefined" && window.parent !== window) window.parent.postMessage({ source: "openretain", event }, "*");
}

export function CancelFlow(p: Props) {
  const [step, setStep] = useState<Step>(p.finished ?? (p.reasons.length ? "survey" : "confirm"));
  const [reason, setReason] = useState<string>("");
  const [feedback, setFeedback] = useState("");
  const [offer, setOffer] = useState<Offer | null>(null);
  const [error, setError] = useState<string | null>(p.expired ? "This cancel link has expired. Open it again from your account page." : null);
  const [contactUrl, setContactUrl] = useState<string | undefined>();
  const [pending, start] = useTransition();
  const t = p.texts;
  const picked = p.reasons.find((r) => r.id === reason);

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
      () => {
        setStep("canceled");
        tellParent("canceled");
      },
    );

  const close = () => {
    tellParent("close");
    if (window.parent === window) history.back();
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
              <textarea rows={3} maxLength={2000} value={feedback} onChange={(e) => setFeedback(e.target.value)} />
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
          <h1>{t.savedMessage}</h1>
          {contactUrl ? (
            <p>
              <a className="flow-btn flow-btn-primary" href={contactUrl} target="_blank" rel="noopener noreferrer">
                Book the call
              </a>
            </p>
          ) : null}
        </div>
      )}

      {step === "canceled" && (
        <div className="flow-done">
          <h1>{t.canceledMessage}</h1>
          {p.supportEmail ? (
            <p>
              Questions? <a href={`mailto:${p.supportEmail}`}>{p.supportEmail}</a>
            </p>
          ) : null}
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
