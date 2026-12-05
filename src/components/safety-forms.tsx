"use client";

import { useActionState } from "react";
import type { ActionState } from "@/app/actions";
import { saveGuardrailsAction, saveHoldoutAction, saveHorizonAction, saveSafetyAction } from "@/app/safety-actions";
import { FormMessage } from "@/components/forms";
import { Button } from "@/components/ui/button";

export interface SwitchRow {
  key: string;
  label: string;
  effect: string;
  off: boolean;
  /** Forced off by OPENRETAIN_KILL: shown checked and locked. */
  forced: boolean;
}

/** Shadow mode, one kill switch per feature, and the fallback cancel URL. */
export function SafetyForm(p: { readOnly: boolean; shadow: boolean; shadowForced: boolean; switches: SwitchRow[]; fallbackUrl: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveSafetyAction, {});
  return (
    <form className="grid gap-5" action={action} data-form="safety">
      <fieldset disabled={p.readOnly} className="grid min-w-0 gap-5">
        <legend className="sr-only">Safety switches</legend>
        <div className="grid gap-1.5">
          <label className="check">
            <input type="checkbox" name="shadowMode" defaultChecked={p.shadow || p.shadowForced} disabled={p.shadowForced} />
            <span>
              <strong>Shadow mode</strong>: cancel flows run and every decision is recorded, but nothing is written to Stripe and no customer email is sent
            </span>
          </label>
          <p className="ml-7 text-[12.5px] text-muted">
            Customers answer the survey and are shown no offer; on Cancel they are sent to the fallback URL below to cancel there. The timeline records what OpenRetain would have done.
            {p.shadowForced ? " Forced on by OPENRETAIN_SHADOW_MODE." : ""}
          </p>
        </div>
        <div className="grid gap-2">
          <p className="text-[13px] font-semibold text-fg">Kill switches: tick a feature to switch it off</p>
          <ul className="grid gap-2.5">
            {p.switches.map((s) => (
              <li key={s.key} className="grid gap-0.5">
                <label className="check">
                  <input type="checkbox" name={`off_${s.key}`} defaultChecked={s.off || s.forced} disabled={s.forced} data-switch={s.key} />
                  Switch off: {s.label}
                </label>
                <span className="ml-7 text-[12.5px] text-muted">
                  {s.effect}
                  {s.forced ? " Forced off by OPENRETAIN_KILL." : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <label className="field">
          Fallback cancel URL
          <input name="fallbackUrl" type="url" defaultValue={p.fallbackUrl} placeholder="https://billing.stripe.com/p/login/..." />
          <span className="text-[12.5px] text-muted">
            Where customers cancel when OpenRetain will not: your Stripe customer portal login link or your own cancel page. Used in shadow mode, when the cancel flow is switched off, on error pages, and by the embed when OpenRetain does not answer (give the same URL to the embed as <code>data-fallback-url</code>).
          </span>
        </label>
      </fieldset>
      {p.readOnly ? null : (
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save switches"}
          </Button>
          <FormMessage state={state} />
        </div>
      )}
    </form>
  );
}

export interface GuardrailValues {
  cooldownDays: number;
  minTenureDays: string;
  plans: string;
  minMrr: string;
  maxPercentOff: string;
  maxDiscountMonths: string;
}

/** Offer guardrails: who gets a save offer and how much one may give away. Empty fields mean no limit. */
export function GuardrailsForm({ readOnly, values }: { readOnly: boolean; values: GuardrailValues }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveGuardrailsAction, {});
  return (
    <form className="grid gap-4" action={action} data-form="guardrails">
      <fieldset disabled={readOnly} className="grid min-w-0 gap-4 sm:grid-cols-2">
        <legend className="sr-only">Offer guardrails</legend>
        <label className="field">
          Days between offers of one kind
          <input name="cooldownDays" type="number" min={0} max={730} required defaultValue={values.cooldownDays} />
          <span className="text-[12.5px] text-muted">Per customer, for discounts, pauses and longer trials. 0: no limit.</span>
        </label>
        <label className="field">
          Minimum days as a customer
          <input name="minTenureDays" type="number" min={0} max={3650} defaultValue={values.minTenureDays} placeholder="No minimum" />
          <span className="text-[12.5px] text-muted">Newer customers see no offer, only the cancel confirmation.</span>
        </label>
        <label className="field">
          Minimum MRR
          <input name="minMrr" type="number" min={0} step="0.01" defaultValue={values.minMrr} placeholder="No minimum" />
          <span className="text-[12.5px] text-muted">A month&rsquo;s price in the subscription&rsquo;s own currency, e.g. 20 for 20.00.</span>
        </label>
        <label className="field">
          Plans that get offers
          <input name="plans" defaultValue={values.plans} placeholder="Every plan" />
          <span className="text-[12.5px] text-muted">Plan names or Stripe price ids, separated by commas.</span>
        </label>
        <label className="field">
          Largest discount (%)
          <input name="maxPercentOff" type="number" min={1} max={100} defaultValue={values.maxPercentOff} placeholder="No limit" />
        </label>
        <label className="field">
          Longest discount (months)
          <input name="maxDiscountMonths" type="number" min={1} max={36} defaultValue={values.maxDiscountMonths} placeholder="No limit" />
        </label>
      </fieldset>
      <p className="text-[12.5px] text-muted">
        Checked on the server when an offer is chosen and again when it is accepted. A discount above the limits is not shown at all (it is never changed into a smaller one), and a &ldquo;talk to us&rdquo; offer is always allowed.
      </p>
      {readOnly ? null : (
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save guardrails"}
          </Button>
          <FormMessage state={state} />
        </div>
      )}
    </form>
  );
}

/** Holdout groups: the share of cancel attempts shown no offer, and of failed payments OpenRetain leaves alone. */
export function HoldoutForm({ readOnly, cancelPct, recoveryPct }: { readOnly: boolean; cancelPct: number; recoveryPct: number }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveHoldoutAction, {});
  return (
    <form className="grid gap-4" action={action} data-form="holdout">
      <fieldset disabled={readOnly} className="grid min-w-0 gap-4 sm:grid-cols-2">
        <legend className="sr-only">Holdout groups</legend>
        <label className="field">
          Cancel attempts shown no offer (%)
          <input name="cancelPct" type="number" min={0} max={50} required defaultValue={cancelPct} />
          <span className="text-[12.5px] text-muted">They answer the survey and go straight to the cancel confirmation.</span>
        </label>
        <label className="field">
          Failed payments left to Stripe (%)
          <input name="recoveryPct" type="number" min={0} max={50} required defaultValue={recoveryPct} />
          <span className="text-[12.5px] text-muted">No recovery email, banner or card-update retry from OpenRetain; Stripe&rsquo;s own retries continue.</span>
        </label>
      </fieldset>
      <p className="text-[12.5px] text-muted">
        Picked at random per cancel attempt and per invoice. The Cancel flows and Failed payments pages compare each holdout with everyone else: the lift and its 95% interval. 0 turns a holdout off; 10% is a common start.
      </p>
      {readOnly ? null : (
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save holdouts"}
          </Button>
          <FormMessage state={state} />
        </div>
      )}
    </form>
  );
}

/** The value horizon: months over which adaptive offers weigh an offer's cost against the MRR it keeps. */
export function HorizonForm({ readOnly, months }: { readOnly: boolean; months: number }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveHorizonAction, {});
  return (
    <form className="grid gap-4" action={action} data-form="value-horizon">
      <fieldset disabled={readOnly} className="grid min-w-0 gap-4 sm:grid-cols-2">
        <legend className="sr-only">Value horizon</legend>
        <label className="field">
          Value horizon (months)
          <input name="valueHorizonMonths" type="number" min={3} max={36} required defaultValue={months} />
          <span className="text-[12.5px] text-muted">3 to 36. 12 is the default; pick about how long a typical customer stays.</span>
        </label>
      </fieldset>
      <p className="text-[12.5px] text-muted">
        Adaptive offers score each save by the share of this many months of MRR it keeps (30% off for 3 months keeps 92.5% of 12 months, 85% of 6). This is a projection. Once 20 saves are 90 days
        old, the stay observed on Save durability replaces part of it; realized revenue on the Overview is what Stripe actually collected.
      </p>
      {readOnly ? null : (
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save horizon"}
          </Button>
          <FormMessage state={state} />
        </div>
      )}
    </form>
  );
}
