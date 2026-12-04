"use client";

import { useActionState, useState } from "react";
import { saveFlowAction, type FlowInput } from "@/app/retention-actions";
import type { ActionState } from "@/app/actions";
import type { Offer, OfferKind, Reason, Segment } from "@/db/schema";
import { FormMessage } from "@/components/forms";

const KINDS: { kind: OfferKind; label: string }[] = [
  { kind: "discount", label: "Discount" },
  { kind: "pause", label: "Pause" },
  { kind: "switch_plan", label: "Switch plan" },
  { kind: "extend_trial", label: "Longer trial" },
  { kind: "contact", label: "Talk to us" },
];

const TEXT_FIELDS: { key: keyof FlowInput["texts"]; label: string }[] = [
  { key: "title", label: "Title" },
  { key: "question", label: "Survey question" },
  { key: "followUpLabel", label: "Follow-up question (free text)" },
  { key: "keepButton", label: "Keep button" },
  { key: "cancelButton", label: "Cancel button" },
  { key: "savedMessage", label: "Message after a save" },
  { key: "canceledMessage", label: "Message after cancelling" },
];

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24) || "item";

const numOrUndef = (v: string) => (v.trim() === "" ? undefined : Number(v));

function uniqueId(base: string, taken: string[]) {
  let id = slug(base);
  let n = 2;
  while (taken.includes(id)) id = `${slug(base)}-${n++}`;
  return id;
}

export function FlowEditor({ flowId, initial, readOnly }: { flowId: number; initial: FlowInput; readOnly: boolean }) {
  const [f, setF] = useState<FlowInput>(initial);
  const [trJson, setTrJson] = useState(JSON.stringify(initial.translations, null, 2));
  const [trError, setTrError] = useState<string | null>(null);
  const [state, action, pending] = useActionState<ActionState, FormData>(saveFlowAction, {});
  const set = <K extends keyof FlowInput>(k: K, v: FlowInput[K]) => setF((x) => ({ ...x, [k]: v }));
  const seg = (patch: Partial<Segment>) => set("segment", { ...f.segment, ...patch });
  const setReason = (i: number, patch: Partial<Reason>) => set("reasons", f.reasons.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setOffer = (i: number, patch: Partial<Offer>) => set("offers", f.offers.map((o, j) => (j === i ? { ...o, ...patch } : o)));

  const [newLocale, setNewLocale] = useState("");
  const addLocale = () => {
    const locale = newLocale.trim();
    if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(locale)) return setTrError("Use a locale code like de, fr or pt-BR.");
    setTrError(null);
    setNewLocale("");
    const keys = [
      ...TEXT_FIELDS.map((t) => [t.key, f.texts[t.key]] as const),
      ...f.reasons.map((r) => [`reason.${r.id}`, r.label] as const),
      ...f.offers.flatMap((o) => [[`offer.${o.id}.title`, o.title] as const, [`offer.${o.id}.body`, o.body] as const]),
    ];
    const next = { ...parsed(), [locale]: Object.fromEntries(keys) };
    setTrJson(JSON.stringify(next, null, 2));
  };
  const parsed = (): Record<string, Record<string, string>> => {
    try {
      return JSON.parse(trJson || "{}");
    } catch {
      return {};
    }
  };

  const payload = (() => {
    try {
      return JSON.stringify({ ...f, translations: JSON.parse(trJson || "{}") });
    } catch {
      return "";
    }
  })();

  return (
    <form
      className="editor"
      action={action}
      data-form="flow"
      onSubmit={(e) => {
        if (!payload) {
          e.preventDefault();
          setTrError("Translations are not valid JSON.");
        } else setTrError(null);
      }}
    >
      <input type="hidden" name="flowId" value={flowId} />
      <input type="hidden" name="payload" value={payload} />
      <fieldset disabled={readOnly}>
        <legend>Basics</legend>
        <div className="cols">
          <label>
            Name
            <input value={f.name} onChange={(e) => set("name", e.target.value)} maxLength={80} required />
          </label>
          <label>
            Status
            <select value={f.status} onChange={(e) => set("status", e.target.value as "active" | "draft")}>
              <option value="active">Active: customers see it</option>
              <option value="draft">Draft: preview only</option>
            </select>
          </label>
          <label>
            A/B weight (0–100)
            <input type="number" min={0} max={100} value={f.weight} onChange={(e) => set("weight", Number(e.target.value))} />
          </label>
        </div>
      </fieldset>

      <fieldset disabled={readOnly}>
        <legend>Who sees it</legend>
        <p className="muted small" style={{ margin: 0 }}>
          Leave everything empty for everyone. Plans match the Stripe price id (price_...) or the product name.
        </p>
        <div className="cols">
          <label>
            Plans (comma separated)
            <input
              value={(f.segment.plans ?? []).join(", ")}
              placeholder="Team, price_1Pq..."
              onChange={(e) =>
                seg({
                  plans: e.target.value
                    .split(",")
                    .map((x) => x.trim())
                    .filter(Boolean),
                })
              }
            />
          </label>
          <label>
            Min MRR
            <input type="number" min={0} value={f.segment.minMrr ?? ""} onChange={(e) => seg({ minMrr: numOrUndef(e.target.value) })} />
          </label>
          <label>
            Max MRR
            <input type="number" min={0} value={f.segment.maxMrr ?? ""} onChange={(e) => seg({ maxMrr: numOrUndef(e.target.value) })} />
          </label>
          <label>
            Customer for at least (days)
            <input type="number" min={0} value={f.segment.minTenureDays ?? ""} onChange={(e) => seg({ minTenureDays: numOrUndef(e.target.value) })} />
          </label>
          <label>
            Customer for at most (days)
            <input type="number" min={0} value={f.segment.maxTenureDays ?? ""} onChange={(e) => seg({ maxTenureDays: numOrUndef(e.target.value) })} />
          </label>
        </div>
        <div className="row">
          {(["month", "year"] as const).map((i) => (
            <label key={i} className="check">
              <input
                type="checkbox"
                checked={(f.segment.intervals ?? []).includes(i)}
                onChange={(e) => {
                  const cur = new Set(f.segment.intervals ?? []);
                  if (e.target.checked) cur.add(i);
                  else cur.delete(i);
                  seg({ intervals: [...cur] });
                }}
              />
              {i === "month" ? "Monthly billing" : "Annual billing"}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset disabled={readOnly}>
        <legend>Texts</legend>
        <div className="cols">
          {TEXT_FIELDS.map((t) => (
            <label key={t.key}>
              {t.label}
              <input value={f.texts[t.key]} onChange={(e) => set("texts", { ...f.texts, [t.key]: e.target.value })} maxLength={300} />
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset disabled={readOnly}>
        <legend>Survey answers</legend>
        <p className="muted small" style={{ margin: 0 }}>
          Each answer leads to an offer (or straight to the cancel confirmation). Ask for free text where you want to learn more.
        </p>
        {f.reasons.map((r, i) => (
          <div className="item" key={i} data-testid="reason">
            <div className="cols">
              <label>
                Answer
                <input value={r.label} onChange={(e) => setReason(i, { label: e.target.value })} maxLength={120} />
              </label>
              <label>
                Then show
                <select value={r.offerId ?? ""} onChange={(e) => setReason(i, { offerId: e.target.value || undefined })}>
                  <option value="">The default offer</option>
                  {f.offers.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.title || o.id}
                    </option>
                  ))}
                  <option value="none">No offer</option>
                </select>
              </label>
            </div>
            <div className="row">
              <label className="check">
                <input type="checkbox" checked={Boolean(r.followUp)} onChange={(e) => setReason(i, { followUp: e.target.checked })} />
                Ask for free text
              </label>
              <button type="button" className="link" onClick={() => set("reasons", f.reasons.filter((_, j) => j !== i))}>
                Remove
              </button>
            </div>
          </div>
        ))}
        <button
          type="button"
          className="quiet"
          onClick={() =>
            set("reasons", [
              ...f.reasons,
              {
                id: uniqueId(
                  "answer",
                  f.reasons.map((r) => r.id),
                ),
                label: "",
              },
            ])
          }
        >
          Add answer
        </button>
      </fieldset>

      <fieldset disabled={readOnly}>
        <legend>Offers</legend>
        {f.offers.map((o, i) => (
          <div className="item" key={i} data-testid="offer">
            <div className="cols">
              <label>
                Kind
                <select value={o.kind} onChange={(e) => setOffer(i, { kind: e.target.value as OfferKind })}>
                  {KINDS.map((k) => (
                    <option key={k.kind} value={k.kind}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Title
                <input value={o.title} onChange={(e) => setOffer(i, { title: e.target.value })} maxLength={120} />
              </label>
              {o.kind === "discount" ? (
                <>
                  <label>
                    Percent off
                    <input type="number" min={1} max={100} value={o.percentOff ?? ""} onChange={(e) => setOffer(i, { percentOff: numOrUndef(e.target.value) })} />
                  </label>
                  <label>
                    For months
                    <input type="number" min={1} max={36} value={o.durationMonths ?? ""} onChange={(e) => setOffer(i, { durationMonths: numOrUndef(e.target.value) })} />
                  </label>
                </>
              ) : null}
              {o.kind === "pause" ? (
                <label>
                  Pause for months
                  <input type="number" min={1} max={12} value={o.pauseMonths ?? ""} onChange={(e) => setOffer(i, { pauseMonths: numOrUndef(e.target.value) })} />
                </label>
              ) : null}
              {o.kind === "switch_plan" ? (
                <>
                  <label>
                    Stripe price id
                    <input value={o.priceId ?? ""} placeholder="price_..." onChange={(e) => setOffer(i, { priceId: e.target.value || undefined })} />
                  </label>
                  <label>
                    Plan label
                    <input value={o.priceLabel ?? ""} placeholder="Starter ($29/mo)" onChange={(e) => setOffer(i, { priceLabel: e.target.value || undefined })} />
                  </label>
                </>
              ) : null}
              {o.kind === "extend_trial" ? (
                <label>
                  Extra trial days
                  <input type="number" min={1} max={90} value={o.trialDays ?? ""} onChange={(e) => setOffer(i, { trialDays: numOrUndef(e.target.value) })} />
                </label>
              ) : null}
              {o.kind === "contact" ? (
                <label>
                  Booking link
                  <input value={o.contactUrl ?? ""} placeholder="https://cal.com/you" onChange={(e) => setOffer(i, { contactUrl: e.target.value || undefined })} />
                </label>
              ) : null}
            </div>
            <label>
              Text
              <textarea rows={2} value={o.body} onChange={(e) => setOffer(i, { body: e.target.value })} maxLength={400} />
            </label>
            <div className="row">
              <span className="muted small">id: {o.id}</span>
              <button type="button" className="link" onClick={() => set("offers", f.offers.filter((_, j) => j !== i))}>
                Remove
              </button>
            </div>
          </div>
        ))}
        <div className="row">
          <button
            type="button"
            className="quiet"
            onClick={() =>
              set("offers", [
                ...f.offers,
                {
                  id: uniqueId(
                    "offer",
                    f.offers.map((o) => o.id),
                  ),
                  kind: "discount",
                  title: "",
                  body: "",
                  percentOff: 20,
                  durationMonths: 3,
                },
              ])
            }
          >
            Add offer
          </button>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            Default offer
            <select value={f.defaultOfferId ?? ""} onChange={(e) => set("defaultOfferId", e.target.value || null)} style={{ width: "auto" }}>
              <option value="">None</option>
              {f.offers.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title || o.id}
                </option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>

      <fieldset disabled={readOnly}>
        <legend>Translations</legend>
        <p className="muted small" style={{ margin: 0 }}>
          The flow opens in the customer&apos;s browser language when a translation exists (or pass <code>data-locale</code>). Missing keys fall back to the texts above.
        </p>
        <textarea rows={8} value={trJson} onChange={(e) => setTrJson(e.target.value)} spellCheck={false} style={{ fontFamily: "var(--font-num)", fontSize: 13 }} aria-label="Translations JSON" />
        <div className="row">
          <input value={newLocale} onChange={(e) => setNewLocale(e.target.value)} placeholder="de" aria-label="New language code" style={{ width: 90 }} />
          <button type="button" className="quiet" onClick={addLocale}>
            Add a language
          </button>
          {trError ? (
            <span className="error" role="alert">
              {trError}
            </span>
          ) : null}
        </div>
      </fieldset>

      <div className="sticky-save">
        <button type="submit" disabled={pending || readOnly}>
          {readOnly ? "Read-only" : pending ? "Saving…" : "Save flow"}
        </button>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
