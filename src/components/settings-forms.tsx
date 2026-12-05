"use client";

import { brand } from "@/config/brand";
import { SubjectField } from "@/components/lifecycle-editor";
import { Mail, Plus, Trash2 } from "lucide-react";
import { useActionState, useState } from "react";
import type { ActionState } from "@/app/actions";
import { rotateEmbedSecretAction, rotateKeysAction, saveBrandingAction, saveDunningAction, saveLegacyHashesAction } from "@/app/retention-actions";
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
        <div role="radiogroup" aria-labelledby="who-emails" className="grid gap-1.5" data-testid="who-emails">
          <p id="who-emails" className="text-[13px] font-semibold text-fg">
            Who emails customers about a failed payment
          </p>
          <label className="check">
            <input type="radio" name="whoEmails" value="openretain" checked={enabled} onChange={() => setEnabled(true)} />
            OpenRetain sends the emails below. Turn off Stripe&rsquo;s own failed-payment emails, or customers get both.
          </label>
          <label className="check">
            <input type="radio" name="whoEmails" value="stripe" checked={!enabled} onChange={() => setEnabled(false)} />
            Stripe sends its own emails; OpenRetain sends none (the banner and the card-update retry still work).
          </label>
          <p className="ml-7 text-[12.5px] text-muted">
            Which Stripe settings to change:{" "}
            <a href={`${brand.repo}/blob/main/docs/stripe-dunning.md`} target="_blank" rel="noreferrer" className="underline underline-offset-[3px]">
              Running alongside Stripe&rsquo;s dunning ↗
            </a>
          </p>
        </div>
        <ol className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {steps.map((s, i) => (
            <li key={i} className="grid min-w-0 content-start gap-3 rounded-[var(--radius-control)] border border-border bg-surface-2/50 p-4" data-testid="dunning-step">
              <div className="flex items-center gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-on-primary">
                  <Mail className="size-4" aria-hidden />
                </span>
                <span className="text-[14px] font-semibold text-fg">Email {i + 1}</span>
                <label className="ml-auto flex items-center gap-1.5 text-[12.5px] text-muted">
                  day
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={s.day}
                    onChange={(e) => set(i, { day: Number(e.target.value) })}
                    aria-label={`Day after the failure, email ${i + 1}`}
                    className="!min-h-8 !w-16 !px-2 !py-1 text-center"
                  />
                </label>
              </div>
              <label className="field">
                Subject
                <SubjectField value={s.subject} onChange={(v) => set(i, { subject: v })} />
              </label>
              <label className="field">
                Body
                <textarea rows={6} className="min-h-[calc(6lh+16px)]" value={s.body} onChange={(e) => set(i, { body: e.target.value })} maxLength={4000} />
              </label>
              {readOnly ? null : (
                <Button type="button" variant="ghost" size="sm" className="justify-self-start px-2" onClick={() => setSteps((x) => x.filter((_, j) => j !== i))}>
                  <Trash2 aria-hidden /> Remove
                </Button>
              )}
            </li>
          ))}
        </ol>
        {steps.length < 6 && !readOnly ? (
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
      {readOnly ? null : (
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save emails"}
          </Button>
          <FormMessage state={state} />
        </div>
      )}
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
      {p.readOnly ? null : (
        <Button type="submit" disabled={pending} className="justify-self-start">
          {pending ? "Saving…" : "Save"}
        </Button>
      )}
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

/** Rotates the embed secret alone: the previous one keeps working for 7 days, the workspace id and webhook URL stay. */
export function RotateEmbedSecret({ graceUntil }: { graceUntil: string | null }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(rotateEmbedSecretAction, {});
  return (
    <form action={action} className="grid gap-2 rounded-[var(--radius-control)] border border-border p-3.5" data-form="rotate-secret">
      <p className="text-[13px] text-fg-2">
        New embed secret, same workspace id. The previous secret keeps working for 7 days while you update <code>OPENRETAIN_SECRET</code> on your server.
        {graceUntil ? ` The previous secret works until ${graceUntil}.` : ""}
      </p>
      <Button type="submit" variant="quiet" size="sm" className="justify-self-start" disabled={pending}>
        Rotate embed secret
      </Button>
      <FormMessage state={state} />
    </form>
  );
}

/**
 * Whether legacy customer hashes (no expiry, no nonce) still open the cancel flow. Off for new workspaces; while it is
 * on, admins see a warning here and on Data health. Removal is planned for 0.4.0 (CHANGELOG, docs/security-review.md).
 */
export function LegacyHashesForm({ on, lastUsed, readOnly }: { on: boolean; lastUsed: string | null; readOnly: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveLegacyHashesAction, {});
  return (
    <form action={action} className="grid gap-2 rounded-[var(--radius-control)] border border-border p-3.5" data-form="legacy-hashes">
      {on ? (
        <p className="text-[12.5px] font-medium text-warn" data-testid="legacy-warning" role="note">
          Legacy hashes are accepted: they never expire and can be replayed. Switch your server to link tokens and turn this off; legacy hashes are removed in 0.4.0.
        </p>
      ) : null}
      <label className="check">
        <input type="checkbox" name="legacyHashes" defaultChecked={on} disabled={readOnly} />
        Also accept legacy customer hashes (deprecated: no expiry and no replay protection)
      </label>
      <p className="text-[12.5px] text-muted" data-testid="legacy-last-used">
        {lastUsed ? `A legacy hash was last used ${lastUsed}.` : "No legacy hash has been used yet."} {on ? "Turn this off once your server signs link tokens." : "Off by default; only link tokens open the flow."}
      </p>
      {readOnly ? null : (
        <Button type="submit" variant="quiet" size="sm" className="justify-self-start" disabled={pending}>
          Save
        </Button>
      )}
      <FormMessage state={state} />
    </form>
  );
}
