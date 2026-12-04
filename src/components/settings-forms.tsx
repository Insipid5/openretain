"use client";

import { useActionState, useState } from "react";
import type { ActionState } from "@/app/actions";
import { rotateKeysAction, saveBrandingAction, saveDunningAction } from "@/app/retention-actions";
import type { DunningStep } from "@/db/schema";
import { FormMessage } from "@/components/forms";

export function DunningEditor({ enabled: e0, steps: s0, readOnly }: { enabled: boolean; steps: DunningStep[]; readOnly: boolean }) {
  const [enabled, setEnabled] = useState(e0);
  const [steps, setSteps] = useState<DunningStep[]>(s0);
  const [state, action, pending] = useActionState<ActionState, FormData>(saveDunningAction, {});
  const set = (i: number, patch: Partial<DunningStep>) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <form className="editor" action={action} data-form="dunning">
      <input type="hidden" name="payload" value={JSON.stringify({ enabled, steps })} />
      <fieldset disabled={readOnly}>
        <legend>Emails</legend>
        <label className="check">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Send recovery emails
        </label>
        {steps.map((s, i) => (
          <div className="item" key={i} data-testid="dunning-step">
            <div className="cols">
              <label>
                Day after the failure
                <input type="number" min={0} max={60} value={s.day} onChange={(e) => set(i, { day: Number(e.target.value) })} />
              </label>
              <label style={{ gridColumn: "span 2" }}>
                Subject
                <input value={s.subject} onChange={(e) => set(i, { subject: e.target.value })} maxLength={150} />
              </label>
            </div>
            <label>
              Body
              <textarea rows={5} value={s.body} onChange={(e) => set(i, { body: e.target.value })} maxLength={4000} />
            </label>
            <button type="button" className="link" style={{ justifySelf: "start" }} onClick={() => setSteps((x) => x.filter((_, j) => j !== i))}>
              Remove
            </button>
          </div>
        ))}
        {steps.length < 6 ? (
          <button
            type="button"
            className="quiet"
            style={{ justifySelf: "start" }}
            onClick={() => setSteps((x) => [...x, { day: (x.at(-1)?.day ?? 0) + 4, subject: "Your payment is still open", body: "Hi {name},\n\nUpdate your card here:\n{link}\n\n{brand}" }])}
          >
            Add email
          </button>
        ) : null}
      </fieldset>
      <div className="row">
        <button type="submit" disabled={pending || readOnly}>
          {readOnly ? "Read-only" : pending ? "Saving…" : "Save emails"}
        </button>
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
      <button type="submit" disabled={pending || p.readOnly}>
        {p.readOnly ? "Read-only" : pending ? "Saving…" : "Save"}
      </button>
      <FormMessage state={state} />
    </form>
  );
}

export function RotateKeys() {
  const [state, action, pending] = useActionState<ActionState, FormData>(rotateKeysAction, {});
  const [sure, setSure] = useState(false);
  return (
    <form action={action} className="row" style={{ marginTop: 12 }}>
      <label className="check">
        <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
        I will update my app and the Stripe webhook URL
      </label>
      <button type="submit" className="quiet" disabled={!sure || pending}>
        Rotate workspace id and secret
      </button>
      <FormMessage state={state} />
    </form>
  );
}
