"use client";

import { CalendarClock, CreditCard, Undo2, type LucideIcon } from "lucide-react";
import { useActionState, useState } from "react";
import type { ActionState } from "@/app/actions";
import { saveLifecycleAction } from "@/app/retention-actions";
import type { LifecycleEmail, LifecycleSettings } from "@/db/schema";
import { FormMessage } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Kind = keyof LifecycleSettings;

const CARDS: { id: Kind; title: string; icon: LucideIcon; when: string; dayLabel: string; maxDays: number; sentType: string; help: string }[] = [
  {
    id: "cardExpiry",
    title: "Card about to expire",
    icon: CreditCard,
    when: "before the card expires",
    dayLabel: "Days before",
    maxDays: 90,
    sentType: "card_expiry_email",
    help: "Sent once per card, before the first charge fails. {link} opens Stripe's update-card page; {date} is the card's last valid day.",
  },
  {
    id: "pauseEnding",
    title: "Pause ending",
    icon: CalendarClock,
    when: "before a pause ends",
    dayLabel: "Days before",
    maxDays: 30,
    sentType: "pause_reminder_email",
    help: "Sent once per pause, so billing that restarts is no surprise. {date} is the day billing resumes; {link} updates the card.",
  },
  {
    id: "winback",
    title: "Win-back",
    icon: Undo2,
    when: "after the subscription ended",
    dayLabel: "Days after",
    maxDays: 365,
    sentType: "winback_email",
    help: "Sent once per cancellation, and never to customers who left long before you turned it on. {link} is your own URL, or a link to a Stripe Checkout for the old plan with the comeback discount. It is marketing: {unsubscribe} is the one-click unsubscribe link (required), and customers who used it never get it again.",
  },
];

const customersText = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "customer" : "customers"}`;

/**
 * Card-expiry, pause-ending and win-back emails: one card each with on/off, timing and the template. `due` is how many
 * customers each email would reach on the next scheduled run with the saved settings (whether it is on or not).
 */
export function LifecycleEditor({ initial, readOnly, sent, due }: { initial: LifecycleSettings; readOnly: boolean; sent: Record<string, number>; due: Record<Kind, number> }) {
  const [lc, setLc] = useState<LifecycleSettings>(initial);
  const [state, action, pending] = useActionState<ActionState, FormData>(saveLifecycleAction, {});
  const set = <K extends Kind>(k: K, patch: Partial<LifecycleSettings[K]>) => setLc((x) => ({ ...x, [k]: { ...x[k], ...patch } }));
  const payload = JSON.stringify({ ...lc, winback: { ...lc.winback, url: lc.winback.url ?? "", address: lc.winback.address ?? "", percentOff: lc.winback.percentOff ?? 0, durationMonths: lc.winback.durationMonths ?? 1 } });
  return (
    <form className="grid gap-5" action={action} data-form="lifecycle">
      <input type="hidden" name="payload" value={payload} />
      <fieldset disabled={readOnly} className="grid min-w-0 gap-5 lg:grid-cols-3">
        <legend className="sr-only">Lifecycle emails</legend>
        {CARDS.map((m) => {
          const e: LifecycleEmail = lc[m.id];
          const Icon = m.icon;
          return (
            <section key={m.id} className="panel grid min-w-0 content-start gap-3.5 px-5 pt-4 pb-5" data-testid={`lifecycle-${m.id}`}>
              <div className="flex items-start gap-3">
                <span className={cn("grid size-10 shrink-0 place-items-center rounded-full", e.enabled ? "bg-primary text-on-primary" : "bg-surface-2 text-muted ring-1 ring-border")}>
                  <Icon className="size-[18px]" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="flex items-center gap-2 text-[16px] font-semibold text-fg">
                    {m.title}
                    <Badge tone={initial[m.id].enabled ? "good" : "neutral"} dot data-testid={`lifecycle-${m.id}-state`}>
                      {initial[m.id].enabled ? "On" : "Off"}
                    </Badge>
                  </h2>
                  <p className="text-[12.5px] text-muted">
                    {e.enabled ? `${e.days} ${e.days === 1 ? "day" : "days"} ${m.when}` : "Not sent"} · {sent[m.sentType] ?? 0} sent in the last 30 days
                  </p>
                </div>
              </div>
              <p className="-mt-1 rounded-[var(--radius-control)] bg-surface-2/70 px-3 py-2 text-[12.5px] text-fg-2" data-testid={`lifecycle-${m.id}-due`}>
                {initial[m.id].enabled
                  ? `Next scheduled run: emails ${customersText(due[m.id] ?? 0)}.`
                  : `Off: nobody is emailed. If you turn it on, the next run would email ${customersText(due[m.id] ?? 0)}.`}
              </p>
              {m.id === "winback" && initial.winback.enabled && !initial.winback.address?.trim() ? (
                <p className="-mt-1 rounded-[var(--radius-control)] bg-warn-soft px-3 py-2 text-[12.5px] text-warn" role="alert" data-testid="lifecycle-winback-no-address">
                  On, but nothing is sent: add your postal address below and save. Win-back emails are marketing and must carry it.
                </p>
              ) : null}
              <p className="-mt-1 text-[12.5px] leading-relaxed text-fg-2 lg:min-h-[3lh]">{m.help}</p>
              <div className="flex flex-wrap items-center justify-between gap-3 border-y border-border py-2.5">
                <label className="check items-center">
                  <input type="checkbox" checked={e.enabled} onChange={(ev) => set(m.id, { enabled: ev.target.checked })} />
                  Send this email
                </label>
                <label className="flex items-center gap-2 text-[12.5px] whitespace-nowrap text-muted">
                  {m.dayLabel.toLowerCase()}
                  <input type="number" min={1} max={m.maxDays} value={e.days} onChange={(ev) => set(m.id, { days: Number(ev.target.value) })} aria-label={m.dayLabel} className="!min-h-8 !w-16 !px-2 !py-1 text-center" />
                </label>
              </div>
              <label className="field">
                Subject
                <SubjectField value={e.subject} onChange={(v) => set(m.id, { subject: v })} />
              </label>
              <label className="field">
                Body
                <textarea rows={9} className="min-h-[calc(8lh+16px)]" value={e.body} onChange={(ev) => set(m.id, { body: ev.target.value })} maxLength={4000} />
              </label>
              {m.id === "winback" ? (
                <div className="grid gap-3 rounded-[var(--radius-control)] border border-border bg-surface-2/60 p-3">
                  <div className="grid grid-cols-2 gap-3">
                    <label className="field">
                      Discount (%)
                      <input type="number" min={0} max={100} value={lc.winback.percentOff ?? 0} onChange={(ev) => set("winback", { percentOff: Number(ev.target.value) })} />
                    </label>
                    <label className="field">
                      For months
                      <input type="number" min={1} max={36} value={lc.winback.durationMonths ?? 1} onChange={(ev) => set("winback", { durationMonths: Number(ev.target.value) })} />
                    </label>
                  </div>
                  <label className="field">
                    Or your own link (optional)
                    <input value={lc.winback.url ?? ""} placeholder="https://example.com/pricing?coupon=BACK30" onChange={(ev) => set("winback", { url: ev.target.value })} />
                  </label>
                  <label className="field">
                    Your postal address (required to send)
                    <input value={lc.winback.address ?? ""} maxLength={300} placeholder="Acme Inc., 1 Main St, Springfield, CA 90000, USA" onChange={(ev) => set("winback", { address: ev.target.value })} />
                  </label>
                </div>
              ) : null}
            </section>
          );
        })}
      </fieldset>
      <p className="text-[12.5px] text-muted">
        Placeholders: <code>{"{name}"}</code> <code>{"{brand}"}</code> <code>{"{link}"}</code> <code>{"{date}"}</code>, and <code>{"{unsubscribe}"}</code> and <code>{"{address}"}</code> in the win-back email
      </p>
      {readOnly ? null : (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save emails"}
          </Button>
          <FormMessage state={state} />
        </div>
      )}
    </form>
  );
}

/** One-line subject that wraps instead of cutting off at narrow widths (Enter does not add a line). */
export function SubjectField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <textarea
      rows={1}
      className="!min-h-9 resize-none"
      value={value}
      maxLength={150}
      onKeyDown={(ev) => {
        if (ev.key === "Enter") ev.preventDefault();
      }}
      onChange={(ev) => onChange(ev.target.value.replace(/\s*\n\s*/g, " "))}
    />
  );
}
