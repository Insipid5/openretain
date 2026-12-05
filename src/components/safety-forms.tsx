"use client";

import { useActionState } from "react";
import type { ActionState } from "@/app/actions";
import { saveSafetyAction } from "@/app/safety-actions";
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
