"use client";

import { ChevronRight, Plus, Trash2 } from "lucide-react";
import { useActionState, useEffect, useState, type ReactNode } from "react";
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

/** `long` texts are sentences: a textarea across both columns that grows with its text, never cut off; `wide` ones get both columns. */
const TEXT_FIELDS: { key: keyof FlowInput["texts"]; label: string; long?: boolean; wide?: boolean }[] = [
  { key: "title", label: "Title" },
  { key: "question", label: "Survey question", wide: true },
  { key: "keepButton", label: "Keep button" },
  { key: "cancelButton", label: "Cancel button" },
  { key: "followUpLabel", label: "Follow-up question (free text)", long: true },
  { key: "savedMessage", label: "Message after a save", long: true },
  { key: "canceledMessage", label: "Message after cancelling", long: true },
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

function Section({ id, title, description, children, disabled }: { id?: string; title: string; description?: ReactNode; children: ReactNode; disabled?: boolean }) {
  return (
    <fieldset id={id} disabled={disabled} className="panel grid min-w-0 scroll-mt-24 gap-4 px-5 pt-4 pb-5">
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
const item = "group/item min-w-0 rounded-[var(--radius-control)] border border-border bg-surface-2/60";

/** One answer or offer as a one-line summary that opens on click; a new, empty item starts open. */
function Item({ summary, empty, children, testId }: { summary: ReactNode; empty: boolean; children: ReactNode; testId: string }) {
  return (
    <details
      className={item}
      data-testid={testId}
      ref={(el) => {
        if (el && !el.dataset.init) {
          el.dataset.init = "1";
          if (empty) el.open = true;
        }
      }}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2.5 px-3.5 py-2 text-[13.5px] text-fg [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 text-muted transition-transform group-open/item:rotate-90" aria-hidden />
        {summary}
      </summary>
      <div className="grid min-w-0 gap-3 border-t border-border px-3.5 pt-3 pb-3.5 [&>*]:min-w-0">{children}</div>
    </details>
  );
}

function offerSummary(o: Offer): string {
  if (o.kind === "discount") return o.percentOff ? `${o.percentOff}% off for ${o.durationMonths ?? 1} mo` : "Discount";
  if (o.kind === "pause") return o.pauseMonths ? `Pause ${o.pauseMonths} mo` : "Pause";
  if (o.kind === "extend_trial") return o.trialDays ? `+${o.trialDays} trial days` : "Longer trial";
  if (o.kind === "switch_plan") return o.priceLabel ? `Switch to ${o.priceLabel}` : "Switch plan";
  return "Talk to us";
}

/** The section in view, for the sticky section nav. */
function useActiveSection(ids: string[]) {
  const [active, setActive] = useState(ids[0]);
  useEffect(() => {
    const els = ids.map((id) => document.getElementById(id)).filter((x): x is HTMLElement => Boolean(x));
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting);
        const first = ids.find((id) => seen.get(id));
        if (first) setActive(first);
      },
      { rootMargin: "-80px 0px -55% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ids]);
  return active;
}

type PreviewStep = "survey" | "offer" | "saved";

export interface PreviewLook {
  /** The admin's theme: the preview uses its light tokens, as the real flow does. */
  theme: string;
  brandName: string;
  accent: string | null;
}

/**
 * What the customer sees, drawn with the cancel flow's own CSS and updated on every keystroke. Always light
 * and in the workspace's brand name and colour, like the real flow, whatever the admin's mode is.
 */
function LivePreview({ f, look }: { f: FlowInput; look: PreviewLook }) {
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
      <div
        className="rounded-[var(--radius-panel)] border border-dashed border-border-strong bg-[var(--bg)] p-3 sm:p-4"
        data-testid="flow-live-preview"
        data-theme={look.theme}
        data-mode="light"
        style={look.accent ? ({ "--accent": look.accent, "--flow-primary": look.accent, "--on-flow-primary": "#fff" } as React.CSSProperties) : undefined}
      >
        <div className="flow-card text-left" aria-label="Preview of the cancel card">
          <div className="flow-head">
            <span className="flow-brand">
              <span className="flow-brand-dot" aria-hidden>
                {look.brandName.trim().slice(0, 1).toUpperCase() || "·"}
              </span>
              {look.brandName || "Your app"}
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
                      className={cn("grid size-[18px] shrink-0 place-items-center rounded-full border-[1.5px] border-[var(--control-edge)]", reasonId === r.id && "border-[var(--flow-primary)] bg-[var(--flow-primary)]")}
                    >
                      {reasonId === r.id ? <span className="size-2 rounded-full bg-[var(--on-flow-primary)]" /> : null}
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
              <div className="flow-actions flow-actions-center">
                <span className="flow-btn flow-btn-primary">Done</span>
              </div>
            </div>
          ) : null}
        </div>
      </div>
      <p className="text-[12px] text-muted">Click an answer in the preview to see the offer it leads to. Brand name and colour come from Install.</p>
    </div>
  );
}

const SECTIONS = [
  { id: "basics", label: "Basics" },
  { id: "who", label: "Who sees it" },
  { id: "texts", label: "Texts" },
  { id: "answers", label: "Answers" },
  { id: "offers", label: "Offers" },
];

const SECTION_IDS = SECTIONS.map((x) => x.id);

type Translations = Record<string, Record<string, string>>;

/** The flow as a customer in `locale` reads it: translated texts, English where a key is missing. */
function localized(f: FlowInput, tr: Translations, locale: string): FlowInput {
  const t = tr[locale];
  if (locale === "en" || !t) return f;
  const pick = (key: string, en: string) => t[key] || en;
  return {
    ...f,
    texts: Object.fromEntries(TEXT_FIELDS.map((x) => [x.key, pick(x.key, f.texts[x.key])])) as FlowInput["texts"],
    reasons: f.reasons.map((r) => ({ ...r, label: pick(`reason.${r.id}`, r.label) })),
    offers: f.offers.map((o) => ({ ...o, title: pick(`offer.${o.id}.title`, o.title), body: pick(`offer.${o.id}.body`, o.body) })),
  };
}

export function FlowEditor({ flowId, initial, readOnly, look }: { flowId: number; initial: FlowInput; readOnly: boolean; look: PreviewLook }) {
  const [f, setF] = useState<FlowInput>(initial);
  const [tr, setTrState] = useState<Translations>(initial.translations);
  const [locale, setLocale] = useState("en");
  const [trJson, setTrJson] = useState<string | null>(null);
  const [trError, setTrError] = useState<string | null>(null);
  const [state, action, pending] = useActionState<ActionState, FormData>(saveFlowAction, {});
  const set = <K extends keyof FlowInput>(k: K, v: FlowInput[K]) => setF((x) => ({ ...x, [k]: v }));
  const seg = (patch: Partial<Segment>) => set("segment", { ...f.segment, ...patch });
  const setReason = (i: number, patch: Partial<Reason>) => set("reasons", f.reasons.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setOffer = (i: number, patch: Partial<Offer>) => set("offers", f.offers.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const en = locale === "en";
  const locales = ["en", ...Object.keys(tr)];
  /** A translatable text: English edits the flow itself, another language edits its translation (English as the placeholder). */
  const text = (key: string, enValue: string, setEn: (v: string) => void) =>
    en
      ? { value: enValue, onChange: (e: { target: { value: string } }) => setEn(e.target.value) }
      : {
          value: tr[locale]?.[key] ?? "",
          placeholder: enValue,
          onChange: (e: { target: { value: string } }) => setTrState((x) => ({ ...x, [locale]: { ...x[locale], [key]: e.target.value } })),
        };

  const [newLocale, setNewLocale] = useState("");
  const addLocale = () => {
    const code = newLocale.trim();
    if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(code)) return setTrError("Use a locale code like de, fr or pt-BR.");
    if (code === "en" || tr[code]) return setTrError(`${code} is already there.`);
    setTrError(null);
    setNewLocale("");
    setTrState((x) => ({ ...x, [code]: {} }));
    setLocale(code);
  };
  const removeLocale = (code: string) => {
    setTrState((x) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== code)));
    setLocale("en");
  };

  const active = useActiveSection(SECTION_IDS);
  const payload = JSON.stringify({ ...f, translations: tr });
  const preview = localized(f, tr, locale);

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
      <form
        className="grid min-w-0 content-start gap-5 pb-4"
        action={action}
        data-form="flow"
        onSubmit={(e) => {
          if (trJson !== null) {
            e.preventDefault();
            setTrError("Apply or close the JSON first.");
          }
        }}
      >
        <input type="hidden" name="flowId" value={flowId} />
        <input type="hidden" name="payload" value={payload} />
        <nav aria-label="Flow sections" className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center gap-1 rounded-b-[var(--radius-control)] border-b border-border bg-[var(--bg)]/95 px-1 py-2 backdrop-blur">
          {SECTIONS.map((x) => (
            <a
              key={x.id}
              href={`#${x.id}`}
              aria-current={active === x.id ? "location" : undefined}
              className="rounded-full px-2.5 py-1 text-[13px] font-medium text-fg-2 max-sm:px-2 hover:bg-surface hover:text-fg aria-[current=location]:bg-primary aria-[current=location]:text-on-primary"
            >
              {x.label}
            </a>
          ))}
        </nav>
        {/* Only the inputs are disabled when read-only: the language tabs and the JSON view change what you
            look at, not the flow, so a demo visitor or viewer can still use them. */}
        <div className="grid min-w-0 gap-5">
          <Section id="basics" title="Basics" disabled={readOnly}>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
              <label className="field sm:col-span-2">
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

          <Section id="who" title="Who sees it" disabled={readOnly} description="Leave everything empty for everyone. Plans match the Stripe price id (price_...) or the product name.">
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

          <div className="grid gap-2.5 rounded-[var(--radius-panel)] border border-border bg-surface-2/60 px-4 py-3" data-testid="flow-languages">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-[13px] font-semibold text-fg">Language</span>
              <div role="tablist" aria-label="Language of the texts below" className="flex flex-wrap gap-0.5 rounded-[var(--radius-control)] border border-border bg-surface p-0.5">
                {locales.map((l) => (
                  <button
                    key={l}
                    type="button"
                    role="tab"
                    aria-selected={locale === l}
                    onClick={() => setLocale(l)}
                    className={cn("h-7 rounded-[calc(var(--radius-control)-2px)] px-2.5 text-[12.5px] font-semibold uppercase text-fg-2 hover:bg-surface-2", locale === l && "bg-primary text-on-primary hover:bg-primary")}
                  >
                    {l}
                  </button>
                ))}
              </div>
              {readOnly ? null : (
                <span className="flex items-center gap-1.5">
                  <input value={newLocale} onChange={(e) => setNewLocale(e.target.value)} placeholder="fr" aria-label="New language code" className="!min-h-8 !w-16 !py-1" />
                  <Button type="button" variant="quiet" size="sm" onClick={addLocale}>
                    <Plus aria-hidden /> Add
                  </Button>
                </span>
              )}
              {!en && !readOnly ? (
                <Button type="button" variant="ghost" size="sm" className="ml-auto px-2" onClick={() => removeLocale(locale)}>
                  <Trash2 aria-hidden /> Remove {locale.toUpperCase()}
                </Button>
              ) : null}
            </div>
            <p className="text-[12.5px] text-muted">
              {en
                ? "The flow opens in the customer's browser language when a translation exists (or pass data-locale). Pick a language to edit its texts below."
                : `Editing the ${locale.toUpperCase()} texts below; empty fields fall back to English. Offers, amounts and rules are shared by all languages.`}
            </p>
            {trError ? (
              <p className="text-[13px] text-bad" role="alert">
                {trError}
              </p>
            ) : null}
          </div>

          <Section id="texts" title={en ? "Texts" : `Texts (${locale.toUpperCase()})`} disabled={readOnly} description="Everything the customer reads. The preview updates as you type.">
            <div className={cols}>
              {TEXT_FIELDS.map((t) =>
                t.long ? (
                  <label key={t.key} className="field sm:col-span-2">
                    {t.label}
                    <textarea rows={2} className="auto-grow" {...text(t.key, f.texts[t.key], (v) => set("texts", { ...f.texts, [t.key]: v }))} maxLength={300} />
                  </label>
                ) : (
                  <label key={t.key} className={cn("field", t.wide && "sm:col-span-2")}>
                    {t.label}
                    <input {...text(t.key, f.texts[t.key], (v) => set("texts", { ...f.texts, [t.key]: v }))} maxLength={300} />
                  </label>
                ),
              )}
            </div>
          </Section>

          <Section id="answers" title={en ? "Survey answers" : `Survey answers (${locale.toUpperCase()})`} disabled={readOnly} description="Each answer leads to an offer (or straight to the cancel confirmation). Ask for free text where you want to learn more.">
            {f.reasons.map((r, i) => (
              <Item
                key={i}
                testId="reason"
                empty={!r.label}
                summary={
                  <>
                    <span className="min-w-0 flex-1 truncate font-medium">{(en ? r.label : tr[locale]?.[`reason.${r.id}`] || r.label) || "New answer"}</span>
                    {r.followUp ? <span className="hidden shrink-0 text-[12px] text-muted sm:inline">free text</span> : null}
                    <span className="shrink-0 truncate text-[12.5px] text-muted">
                      → {r.offerId === "adaptive" ? `adaptive (${(r.candidates ?? []).length})` : r.offerId === "none" ? "no offer" : r.offerId ? f.offers.find((o) => o.id === r.offerId)?.title || r.offerId : "default offer"}
                    </span>
                  </>
                }
              >
                <div className={cols}>
                  <label className="field sm:col-span-2">
                    Answer
                    <input {...text(`reason.${r.id}`, r.label, (v) => setReason(i, { label: v }))} maxLength={120} />
                  </label>
                  <label className="field">
                    Then show
                    <select
                      disabled={!en}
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
                      <option value="adaptive">Adaptive: the offer that keeps the most MRR, of 2–4</option>
                      <option value="none">No offer</option>
                    </select>
                  </label>
                </div>
                {r.offerId === "adaptive" ? (
                  <fieldset className="grid gap-2 rounded-[var(--radius-control)] border border-dashed border-border-strong bg-surface px-3 py-2.5" data-testid="adaptive-candidates">
                    <legend className="px-1 text-[12.5px] font-medium text-fg">Candidates</legend>
                    <p className="text-[12.5px] text-muted">
                      Pick 2 to 4. Each customer sees one, chosen by Thompson sampling on the MRR each kept for this answer over the value horizon (12 months unless changed on the Safety page; there a cancel keeps 0, 30% off for 3 months keeps 92.5%, a call 0). A deeper discount is shown more only when it is taken often enough to pay for itself; the others keep a small share.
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
                  {readOnly || !en ? null : (
                    <Button type="button" variant="ghost" size="sm" className="px-2" onClick={() => set("reasons", f.reasons.filter((_, j) => j !== i))}>
                    <Trash2 aria-hidden /> Remove
                  </Button>
                  )}
                </div>
              </Item>
            ))}
            {readOnly || !en ? null : (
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
            )}
          </Section>

          <Section id="offers" title={en ? "Offers" : `Offers (${locale.toUpperCase()})`} disabled={readOnly}>
            {f.offers.map((o, i) => (
              <Item
                key={i}
                testId="offer"
                empty={!o.title}
                summary={
                  <>
                    <span className="min-w-0 flex-1 truncate font-medium">{(en ? o.title : tr[locale]?.[`offer.${o.id}.title`] || o.title) || "New offer"}</span>
                    {f.defaultOfferId === o.id ? <span className="hidden shrink-0 text-[12px] text-muted sm:inline">default</span> : null}
                    <span className="shrink-0 text-[12.5px] text-muted num">{offerSummary(o)}</span>
                  </>
                }
              >
                <div className={cols}>
                  <label className="field">
                    Kind
                    <select value={o.kind} disabled={!en} onChange={(e) => setOffer(i, { kind: e.target.value as OfferKind })}>
                      {KINDS.map((k) => (
                        <option key={k.kind} value={k.kind}>
                          {k.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    Title
                    <input {...text(`offer.${o.id}.title`, o.title, (v) => setOffer(i, { title: v }))} maxLength={120} />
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
                    <label className="field sm:col-span-2">
                      Booking link
                      <input value={o.contactUrl ?? ""} placeholder="https://cal.com/you" onChange={(e) => setOffer(i, { contactUrl: e.target.value || undefined })} />
                    </label>
                  ) : null}
                </div>
                <label className="field">
                  Text
                  <textarea rows={2} className="auto-grow" {...text(`offer.${o.id}.body`, o.body, (v) => setOffer(i, { body: v }))} maxLength={400} />
                </label>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] text-muted num">id: {o.id}</span>
                  {readOnly || !en ? null : (
                    <Button type="button" variant="ghost" size="sm" className="px-2" onClick={() => set("offers", f.offers.filter((_, j) => j !== i))}>
                    <Trash2 aria-hidden /> Remove
                  </Button>
                  )}
                </div>
              </Item>
            ))}
            <div className="flex flex-wrap items-end justify-between gap-3">
              {readOnly || !en ? <span /> : (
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
              )}
              <label className="field min-w-[200px]">
                Default offer
                <select value={f.defaultOfferId ?? ""} disabled={!en} onChange={(e) => set("defaultOfferId", e.target.value || null)}>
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

          <details className="panel px-5 py-3.5" onToggle={(e) => setTrJson(e.currentTarget.open ? JSON.stringify(tr, null, 2) : null)}>
            <summary className="cursor-pointer text-[13.5px] font-medium text-fg">{readOnly ? "View translations as JSON" : "Edit translations as JSON"}</summary>
            {trJson !== null ? (
              <div className="mt-3 grid gap-2.5">
                <textarea rows={10} value={trJson} readOnly={readOnly} onChange={(e) => setTrJson(e.target.value)} spellCheck={false} className="font-mono text-[12.5px]" aria-label="Translations JSON" />
                <div className="flex flex-wrap items-center gap-2">
                  {readOnly ? null : <Button
                    type="button"
                    variant="quiet"
                    size="sm"
                    onClick={() => {
                      try {
                        const next = JSON.parse(trJson || "{}") as Translations;
                        if (typeof next !== "object" || Array.isArray(next)) throw new Error();
                        setTrState(next);
                        setTrError(null);
                        if (locale !== "en" && !next[locale]) setLocale("en");
                      } catch {
                        setTrError("Translations are not valid JSON.");
                      }
                    }}
                  >
                    Apply JSON
                  </Button>}
                  <span className="text-[12px] text-muted">
                    Keys: <code>title</code>, <code>reason.&lt;id&gt;</code>, <code>offer.&lt;id&gt;.title</code>, <code>offer.&lt;id&gt;.body</code>.
                  </span>
                </div>
              </div>
            ) : null}
          </details>
        </div>

        {readOnly ? null : (
          <div className="sticky bottom-3 z-20 -mx-1 mt-2 flex flex-wrap items-center gap-3 rounded-[var(--radius-panel)] border border-border-strong bg-surface px-4 py-3 shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.25),var(--shadow-pop)]">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save flow"}
            </Button>
            <span className="text-[12.5px] text-muted">Changes apply to the next customer who opens this flow.</span>
            <FormMessage state={state} />
          </div>
        )}
      </form>
      <aside className="min-w-0 xl:sticky xl:top-6 xl:self-start" aria-label="Live preview">
        <LivePreview f={preview} look={look} />
      </aside>
    </div>
  );
}
