"use client";

import { Mail, Plus, Trash2 } from "lucide-react";
import { useActionState, useState } from "react";
import type { ActionState } from "@/app/actions";
import { rotateKeysAction, saveBrandingAction, saveDunningAction } from "@/app/retention-actions";
import type { DunningStep } from "@/db/schema";
import { FormMessage } from "@/components/forms";
import { Button } from "@/components/ui/button";

/** The recovery email schedule: one card per email on a day line, editable in place. */
export function DunningEditor({ enabled: e0, steps: s0, readOnly }: { enabled: boolean; steps: DunningStep[]; readOnly: boolean }) {
  const [enabled, setEnabled] = useState(e0);
  const [steps, setSteps] = useState<DunningStep[]>(s0);
  const [state, action, pending] = useActionState<ActionState, FormData>(saveDunningAction, {});
  const set = (i: number, patch: Partial<DunningStep>) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <form className="grid gap-4" action={action} data-form="dunning">
      <input type="hidden" name="payload" value={JSON.stringify({ enabled, steps })} />
      <fieldset disabled={readOnly} className="grid min-w-0 gap-4">
        <legend className="sr-only">Recovery emails</legend>
        <label className="check">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Send recovery emails
        </label>
        <ol className="relative grid gap-3">
          {steps.map((s, i) => (
            <li key={i} className="relative grid gap-3 rounded-[var(--radius-control)] border border-border bg-surface-2/60 p-3.5 sm:grid-cols-[92px_minmax(0,1fr)] sm:gap-4" data-testid="dunning-step">
              <div className="flex items-center gap-2 sm:flex-col sm:items-start">
                <span className="grid size-9 place-items-center rounded-full bg-primary text-on-primary">
                  <Mail className="size-4" aria-hidden />
                </span>
                <label className="field w-full max-w-[120px]">
                  <span className="text-muted label">Day</span>
                  <input type="number" min={0} max={60} value={s.day} onChange={(e) => set(i, { day: Number(e.target.value) })} aria-label={`Day after the failure, email ${i + 1}`} />
                </label>
              </div>
              <div className="grid min-w-0 gap-2.5">
                <label className="field">
                  Subject
                  <input value={s.subject} onChange={(e) => set(i, { subject: e.target.value })} maxLength={150} />
                </label>
                <label className="field">
                  Body
                  <textarea rows={4} value={s.body} onChange={(e) => set(i, { body: e.target.value })} maxLength={4000} />
                </label>
                <Button type="button" variant="ghost" size="sm" className="justify-self-start px-2" onClick={() => setSteps((x) => x.filter((_, j) => j !== i))}>
                  <Trash2 aria-hidden /> Remove
                </Button>
              </div>
            </li>
          ))}
        </ol>
        {steps.length < 6 ? (
          <Button
            type="button"
            variant="quiet"
            className="justify-self-start"
            onClick={() => setSteps((x) => [...x, { day: (x.at(-1)?.day ?? 0) + 4, subject: "Your payment is still open", body: "Hi {name},\n\nUpdate your card here:\n{link}\n\n{brand}" }])}
          >
            <Plus aria-hidden /> Add email
          </Button>
        ) : null}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <Button type="submit" disabled={pending || readOnly}>
          {readOnly ? "Read-only" : pending ? "Saving…" : "Save emails"}
        </Button>
        <FormMessage state={state} />
      </div>
    </form>
  );
}

export function BrandingForm(p: { readOnly: boolean; brandName: string; accent: string; supportEmail: string; oneClickCancel: boolean; poweredBy: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveBrandingAction, {});
  return (
    <form className="stack" action={action} data-form="branding">
      <label>
        Name shown on the cancel flow
        <input name="brandName" defaultValue={p.brandName} maxLength={60} disabled={p.readOnly} />
      </label>
      <label>
        Accent colour (optional)
        <input name="accent" defaultValue={p.accent} placeholder="#B07D1A" maxLength={7} disabled={p.readOnly} />
      </label>
      <label>
        Support email shown after cancelling (optional)
        <input name="supportEmail" type="email" defaultValue={p.supportEmail} disabled={p.readOnly} />
      </label>
      <label className="check">
        <input type="checkbox" name="oneClickCancel" defaultChecked={p.oneClickCancel} disabled={p.readOnly} />
        Show &quot;Cancel subscription&quot; on every step (click-to-cancel rules in several US states and the EU)
      </label>
      <label className="check">
        <input type="checkbox" name="poweredBy" defaultChecked={p.poweredBy} disabled={p.readOnly} />
        Show a small &quot;Cancel flow by OpenRetain&quot; link
      </label>
      <Button type="submit" disabled={pending || p.readOnly} className="justify-self-start">
        {p.readOnly ? "Read-only" : pending ? "Saving…" : "Save"}
      </Button>
      <FormMessage state={state} />
    </form>
  );
}

export function RotateKeys() {
  const [state, action, pending] = useActionState<ActionState, FormData>(rotateKeysAction, {});
  const [sure, setSure] = useState(false);
  return (
    <form action={action} className="grid gap-3 rounded-[var(--radius-control)] border border-dashed border-bad/40 p-3.5">
      <label className="check">
        <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />I will update my app and the Stripe webhook URL
      </label>
      <Button type="submit" variant="danger" size="sm" className="justify-self-start" disabled={!sure || pending}>
        Rotate workspace id and secret
      </Button>
      <FormMessage state={state} />
    </form>
  );
}
