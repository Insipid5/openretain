"use client";

import { Plus, Trash2 } from "lucide-react";
import { useActionState, useState, type ReactNode } from "react";
import { saveFlowAction, type FlowInput } from "@/app/retention-actions";
import type { ActionState } from "@/app/actions";
import type { Offer, OfferKind, Reason, Segment } from "@/db/schema";
import { FormMessage } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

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

function Section({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <fieldset className="panel grid min-w-0 gap-4 px-5 pt-4 pb-5">
      <legend className="sr-only">{title}</legend>
      <div>
        <h2 className="text-[16px] font-semibold text-fg">{title}</h2>
        {description ? <p className="mt-0.5 text-[13px] text-muted">{description}</p> : null}
      </div>
      {children}
    </fieldset>
  );
}

const cols = "grid gap-3 sm:grid-cols-2";
const item = "grid gap-3 rounded-[var(--radius-control)] border border-border bg-surface-2/60 p-3.5";

type PreviewStep = "survey" | "offer" | "saved";

/** What the customer sees, drawn with the cancel flow's own CSS and updated on every keystroke. */
function LivePreview({ f }: { f: FlowInput }) {
  const [step, setStep] = useState<PreviewStep>("survey");
  const [reasonId, setReasonId] = useState<string | null>(null);
  const reason = f.reasons.find((r) => r.id === reasonId) ?? null;
  const offerFor = (r: Reason | null): Offer | null => {
    if (r?.offerId === "none") return null;
    // Adaptive: the preview shows the first candidate; real customers get the one the sampler picks.
    const id = r?.offerId === "adaptive" ? r.candidates?.[0] : r?.offerId || f.defaultOfferId;
    return f.offers.find((o) => o.id === id) ?? null;
  };
  const offer = offerFor(reason) ?? (reason ? null : f.offers[0] ?? null);
  const tabs: { id: PreviewStep; label: string }[] = [
    { id: "survey", label: "Survey" },
    { id: "offer", label: "Offer" },
    { id: "saved", label: "Kept" },
  ];
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-fg">Live preview</h2>
        <div role="tablist" aria-label="Preview step" className="flex gap-0.5 rounded-[var(--radius-control)] border border-border bg-surface p-0.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={step === t.id}
              onClick={() => setStep(t.id)}
              className={cn("h-7 rounded-[calc(var(--radius-control)-2px)] px-2.5 text-[12.5px] font-medium text-fg-2 hover:bg-surface-2", step === t.id && "bg-primary text-on-primary hover:bg-primary")}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div className="rounded-[var(--radius-panel)] border border-dashed border-border-strong bg-[var(--bg)] p-3 sm:p-4" data-testid="flow-live-preview">
        <div className="flow-card text-left" aria-label="Preview of the cancel card">
          <div className="flow-head">
            <span className="flow-brand">
              <span className="flow-brand-dot" aria-hidden>
                A
              </span>
              Your app
            </span>
            <span className="flow-x" aria-hidden>
              ×
            </span>
          </div>
          {step === "survey" ? (
            <>
              <h3 className="mt-3.5 mb-1.5 text-[22px] leading-tight text-ink display">{f.texts.title || "Title"}</h3>
              <p className="flow-sub">{f.texts.question || "Survey question"}</p>
              <div className="grid gap-2">
                {f.reasons.map((r) => (
                  <button key={r.id} type="button" onClick={() => setReasonId(r.id)} className="flow-reason text-left" data-checked={reasonId === r.id}>
                    <span
                      aria-hidden
                      className={cn("grid size-[18px] shrink-0 place-items-center rounded-full border-[1.5px] border-border-strong", reasonId === r.id && "border-[var(--accent)] bg-[var(--accent)]")}
                    >
                      {reasonId === r.id ? <span className="size-2 rounded-full bg-[var(--on-accent)]" /> : null}
                    </span>
                    {r.label || "Answer"}
                  </button>
                ))}
              </div>
              {reason?.followUp ? (
                <div className="flow-follow mt-3">
                  {f.texts.followUpLabel}
                  <div className="h-14 rounded-[var(--radius-control)] border border-border-strong bg-surface" />
                </div>
              ) : null}
              <div className="flow-actions">
                <span className="flow-btn flow-btn-quiet">{f.texts.keepButton || "Keep"}</span>
                <span className="flow-btn flow-btn-primary">Continue</span>
              </div>
            </>
          ) : null}
          {step === "offer" ? (
            offer ? (
              <div className="flow-offer">
                <p className="flow-eyebrow">An offer before you go</p>
                <h3 className="my-2 text-[28px] leading-tight text-ink display">{offer.title || "Offer title"}</h3>
                <p className="flow-body">{offer.body || "Offer text"}</p>
                <div className="flow-actions justify-center">
                  <span className="flow-btn flow-btn-quiet">No thanks</span>
                  <span className="flow-btn flow-btn-primary">{offer.kind === "contact" ? "Yes, let's talk" : "Accept offer"}</span>
                </div>
              </div>
            ) : (
              <p className="py-10 text-center text-[13.5px] text-muted">{reason ? "This answer goes straight to the cancel confirmation." : "No offer yet: add one below."}</p>
            )
          ) : null}
          {step === "saved" ? (
            <div className="flow-done">
              <span className="flow-kept">Kept</span>
              <h3 className="mt-4 text-[22px] leading-tight text-ink display">{f.texts.savedMessage || "Message after a save"}</h3>
            </div>
          ) : null}
        </div>
      </div>
      <p className="text-[12px] text-muted">Click an answer in the preview to see the offer it leads to. The real flow uses your brand colour from Install.</p>
    </div>
  );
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
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
      <form
        className="grid min-w-0 content-start gap-5"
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
        <fieldset disabled={readOnly} className="grid min-w-0 gap-5">
          <legend className="sr-only">Flow</legend>
          <Section title="Basics">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="field">
                Name
                <input value={f.name} onChange={(e) => set("name", e.target.value)} maxLength={80} required />
              </label>
              <label className="field">
                Status
                <select value={f.status} onChange={(e) => set("status", e.target.value as "active" | "draft")}>
                  <option value="active">Active: customers see it</option>
                  <option value="draft">Draft: preview only</option>
                </select>
              </label>
              <label className="field">
                A/B weight (0–100)
                <input type="number" min={0} max={100} value={f.weight} onChange={(e) => set("weight", Number(e.target.value))} />
              </label>
            </div>
          </Section>

          <Section title="Who sees it" description="Leave everything empty for everyone. Plans match the Stripe price id (price_...) or the product name.">
            <div className={cols}>
              <label className="field sm:col-span-2">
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
              <label className="field">
                Min MRR
                <input type="number" min={0} value={f.segment.minMrr ?? ""} onChange={(e) => seg({ minMrr: numOrUndef(e.target.value) })} />
              </label>
              <label className="field">
                Max MRR
                <input type="number" min={0} value={f.segment.maxMrr ?? ""} onChange={(e) => seg({ maxMrr: numOrUndef(e.target.value) })} />
              </label>
              <label className="field">
                Customer for at least (days)
                <input type="number" min={0} value={f.segment.minTenureDays ?? ""} onChange={(e) => seg({ minTenureDays: numOrUndef(e.target.value) })} />
              </label>
              <label className="field">
                Customer for at most (days)
                <input type="number" min={0} value={f.segment.maxTenureDays ?? ""} onChange={(e) => seg({ maxTenureDays: numOrUndef(e.target.value) })} />
              </label>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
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
          </Section>

          <Section title="Texts" description="Everything the customer reads. The preview updates as you type.">
            <div className={cols}>
              {TEXT_FIELDS.map((t) => (
                <label key={t.key} className="field">
                  {t.label}
                  <input value={f.texts[t.key]} onChange={(e) => set("texts", { ...f.texts, [t.key]: e.target.value })} maxLength={300} />
                </label>
              ))}
            </div>
          </Section>

          <Section title="Survey answers" description="Each answer leads to an offer (or straight to the cancel confirmation). Ask for free text where you want to learn more.">
            {f.reasons.map((r, i) => (
              <div className={item} key={i} data-testid="reason">
                <div className={cols}>
                  <label className="field">
                    Answer
                    <input value={r.label} onChange={(e) => setReason(i, { label: e.target.value })} maxLength={120} />
                  </label>
                  <label className="field">
                    Then show
                    <select
                      value={r.offerId ?? ""}
                      onChange={(e) =>
                        setReason(i, {
                          offerId: e.target.value || undefined,
                          candidates: e.target.value === "adaptive" ? (r.candidates?.length ? r.candidates : f.offers.slice(0, 2).map((o) => o.id)) : undefined,
                        })
                      }
                    >
                      <option value="">The default offer</option>
                      {f.offers.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.title || o.id}
                        </option>
                      ))}
                      <option value="adaptive">Adaptive: the best of 2–4 offers</option>
                      <option value="none">No offer</option>
                    </select>
                  </label>
                </div>
                {r.offerId === "adaptive" ? (
                  <fieldset className="grid gap-2 rounded-[var(--radius-control)] border border-dashed border-border-strong bg-surface px-3 py-2.5" data-testid="adaptive-candidates">
                    <legend className="px-1 text-[12.5px] font-medium text-fg">Candidates</legend>
                    <p className="text-[12.5px] text-muted">
                      Pick 2 to 4. Each customer sees one, chosen by Thompson sampling on how often each was taken for this answer; the better offer is shown more, the others keep a small share.
                    </p>
                    <div className="flex flex-wrap gap-x-5 gap-y-1.5">
                      {f.offers.map((o) => {
                        const on = (r.candidates ?? []).includes(o.id);
                        return (
                          <label key={o.id} className="check">
                            <input
                              type="checkbox"
                              checked={on}
                              disabled={!on && (r.candidates ?? []).length >= 4}
                              onChange={(e) => setReason(i, { candidates: e.target.checked ? [...(r.candidates ?? []), o.id] : (r.candidates ?? []).filter((x) => x !== o.id) })}
                            />
                            {o.title || o.id}
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                ) : null}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="check">
                    <input type="checkbox" checked={Boolean(r.followUp)} onChange={(e) => setReason(i, { followUp: e.target.checked })} />
                    Ask for free text
                  </label>
                  <Button type="button" variant="ghost" size="sm" className="px-2" onClick={() => set("reasons", f.reasons.filter((_, j) => j !== i))}>
                    <Trash2 aria-hidden /> Remove
                  </Button>
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="quiet"
              className="justify-self-start"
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
              <Plus aria-hidden /> Add answer
            </Button>
          </Section>

          <Section title="Offers">
            {f.offers.map((o, i) => (
              <div className={item} key={i} data-testid="offer">
                <div className={cols}>
                  <label className="field">
                    Kind
                    <select value={o.kind} onChange={(e) => setOffer(i, { kind: e.target.value as OfferKind })}>
                      {KINDS.map((k) => (
                        <option key={k.kind} value={k.kind}>
                          {k.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    Title
                    <input value={o.title} onChange={(e) => setOffer(i, { title: e.target.value })} maxLength={120} />
                  </label>
                  {o.kind === "discount" ? (
                    <>
                      <label className="field">
                        Percent off
                        <input type="number" min={1} max={100} value={o.percentOff ?? ""} onChange={(e) => setOffer(i, { percentOff: numOrUndef(e.target.value) })} />
                      </label>
                      <label className="field">
                        For months
                        <input type="number" min={1} max={36} value={o.durationMonths ?? ""} onChange={(e) => setOffer(i, { durationMonths: numOrUndef(e.target.value) })} />
                      </label>
                    </>
                  ) : null}
                  {o.kind === "pause" ? (
                    <label className="field">
                      Pause for months
                      <input type="number" min={1} max={12} value={o.pauseMonths ?? ""} onChange={(e) => setOffer(i, { pauseMonths: numOrUndef(e.target.value) })} />
                    </label>
                  ) : null}
                  {o.kind === "switch_plan" ? (
                    <>
                      <label className="field">
                        Stripe price id
                        <input value={o.priceId ?? ""} placeholder="price_..." onChange={(e) => setOffer(i, { priceId: e.target.value || undefined })} />
                      </label>
                      <label className="field">
                        Plan label
                        <input value={o.priceLabel ?? ""} placeholder="Starter ($29/mo)" onChange={(e) => setOffer(i, { priceLabel: e.target.value || undefined })} />
                      </label>
                    </>
                  ) : null}
                  {o.kind === "extend_trial" ? (
                    <label className="field">
                      Extra trial days
                      <input type="number" min={1} max={90} value={o.trialDays ?? ""} onChange={(e) => setOffer(i, { trialDays: numOrUndef(e.target.value) })} />
                    </label>
                  ) : null}
                  {o.kind === "contact" ? (
                    <label className="field">
                      Booking link
                      <input value={o.contactUrl ?? ""} placeholder="https://cal.com/you" onChange={(e) => setOffer(i, { contactUrl: e.target.value || undefined })} />
                    </label>
                  ) : null}
                </div>
                <label className="field">
                  Text
                  <textarea rows={2} value={o.body} onChange={(e) => setOffer(i, { body: e.target.value })} maxLength={400} />
                </label>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] text-muted num">id: {o.id}</span>
                  <Button type="button" variant="ghost" size="sm" className="px-2" onClick={() => set("offers", f.offers.filter((_, j) => j !== i))}>
                    <Trash2 aria-hidden /> Remove
                  </Button>
                </div>
              </div>
            ))}
            <div className="flex flex-wrap items-end justify-between gap-3">
              <Button
                type="button"
                variant="quiet"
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
                <Plus aria-hidden /> Add offer
              </Button>
              <label className="field min-w-[200px]">
                Default offer
                <select value={f.defaultOfferId ?? ""} onChange={(e) => set("defaultOfferId", e.target.value || null)}>
                  <option value="">None</option>
                  {f.offers.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.title || o.id}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </Section>

          <Section
            title="Translations"
            description={
              <>
                The flow opens in the customer&apos;s browser language when a translation exists (or pass <code>data-locale</code>). Missing keys fall back to the texts above.
              </>
            }
          >
            <textarea rows={8} value={trJson} onChange={(e) => setTrJson(e.target.value)} spellCheck={false} className="font-mono text-[12.5px]" aria-label="Translations JSON" />
            <div className="flex flex-wrap items-center gap-2">
              <input value={newLocale} onChange={(e) => setNewLocale(e.target.value)} placeholder="de" aria-label="New language code" className="w-24" />
              <Button type="button" variant="quiet" onClick={addLocale}>
                Add a language
              </Button>
              {trError ? (
                <span className="text-[13px] text-bad" role="alert">
                  {trError}
                </span>
              ) : null}
            </div>
          </Section>
        </fieldset>

        <div className="sticky bottom-0 z-20 -mx-1 flex flex-wrap items-center gap-3 rounded-[var(--radius-panel)] border border-border bg-surface/95 px-4 py-3 shadow-[var(--shadow-pop)] backdrop-blur">
          <Button type="submit" disabled={pending || readOnly}>
            {readOnly ? "Read-only" : pending ? "Saving…" : "Save flow"}
          </Button>
          <FormMessage state={state} />
        </div>
      </form>
      <aside className="min-w-0 xl:sticky xl:top-6 xl:self-start" aria-label="Live preview">
        <LivePreview f={f} />
      </aside>
    </div>
  );
}
