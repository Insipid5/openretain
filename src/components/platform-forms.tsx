"use client";

import { KeyRound, RefreshCw, RotateCcw, Send, ShieldCheck } from "lucide-react";
import { useActionState } from "react";
import type { ActionState } from "@/app/actions";
import {
  checkStripeKeyAction,
  createApiTokenAction,
  replayEventAction,
  retryWebhookAction,
  revokeApiTokenAction,
  saveAlertRulesAction,
  saveMyNotificationsAction,
  sendTestDigestAction,
  syncStripeNowAction,
  type TokenState,
} from "@/app/platform-actions";
import { FormMessage } from "@/components/forms";
import { Button } from "@/components/ui/button";
import { CodeBox } from "@/components/ui/code-box";
import type { AlertKind } from "@/db/schema";

/** Creates a token and shows it once, with ready-to-paste curl and MCP snippets. */
export function CreateTokenForm({ origin }: { origin: string }) {
  const [state, action, pending] = useActionState<TokenState, FormData>(createApiTokenAction, {});
  return (
    <div className="grid gap-3">
      <form action={action} className="flex flex-wrap items-end gap-3" data-form="create-token">
        <label className="field min-w-0 flex-[1_1_16rem]">
          Token name
          <input name="name" placeholder="Claude, Metabase, weekly script…" required maxLength={80} />
        </label>
        <fieldset className="grid min-w-0 flex-[1_1_100%] gap-1.5 text-[13px]" data-testid="token-scopes">
          <legend className="mb-1 text-[12.5px] text-muted">What it may do: aggregate metrics always; tick more only if the tool needs it.</legend>
          <label className="check">
            <input type="checkbox" name="scope:customers:read" />
            Customer-level data (names, emails, at-risk list, cancel attempts, failed payments)
          </label>
          <label className="check">
            <input type="checkbox" name="scope:signals:write" />
            Write usage and health signals for the at-risk score
          </label>
        </fieldset>
        <Button type="submit" disabled={pending}>
          <KeyRound aria-hidden />
          {pending ? "Creating…" : "Create token"}
        </Button>
      </form>
      <FormMessage state={state} />
      {state.token ? (
        <div className="grid gap-3" data-testid="new-token">
          <CodeBox code={state.token} label="Your new token" lang="Token, shown once" testId="new-token-value" />
          <CodeBox code={`curl -H "Authorization: Bearer ${state.token}" \\\n  "${origin}/api/v1/metrics?range=30"`} label="curl" lang="Try it" />
          <CodeBox code={`claude mcp add --transport http openretain ${origin}/api/mcp \\\n  --header "Authorization: Bearer ${state.token}"`} label="Claude Code" lang="Claude Code" />
        </div>
      ) : null}
    </div>
  );
}

export function RevokeTokenButton({ id, name }: { id: number; name: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(revokeApiTokenAction, {});
  return (
    <form
      action={action}
      className="inline-flex flex-col items-end gap-1"
      onSubmit={(e) => {
        if (!confirm(`Revoke “${name}”? Anything using it stops working at once.`)) e.preventDefault();
      }}
    >
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="danger" size="sm" disabled={pending} aria-label={`Revoke ${name}`}>
        Revoke
      </Button>
      {state.error ? <span className="text-[12px] text-bad">{state.error}</span> : null}
    </form>
  );
}

export interface RuleRow {
  kind: AlertKind;
  title: string;
  description: string;
  enabled: boolean;
  threshold: number | null;
  unit: string;
  min?: number;
  max?: number;
  step?: number;
  slack: boolean;
  email: boolean;
}

/** The alert rules: one card per rule with on/off, threshold and where it goes, plus the digest's Slack switch. */
export function AlertRulesForm({ rules, digestSlack, slackConnected, readOnly }: { rules: RuleRow[]; digestSlack: boolean; slackConnected: boolean; readOnly: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveAlertRulesAction, {});
  return (
    <form action={action} className="grid gap-4" data-form="alert-rules">
      <fieldset disabled={readOnly} className="grid min-w-0 gap-3">
        <legend className="sr-only">Alert rules</legend>
        <ul className="grid gap-3 md:grid-cols-2">
          {rules.map((r) => (
            <li key={r.kind} className="grid min-w-0 content-start gap-3 rounded-[var(--radius-control)] border border-border bg-surface-2/50 p-4 md:odd:last:col-span-2" data-testid={`rule-${r.kind}`}>
              <label className="check">
                <input type="checkbox" name={`enabled.${r.kind}`} defaultChecked={r.enabled} />
                <span className="grid gap-0.5">
                  <span className="text-[14px] font-semibold text-fg">{r.title}</span>
                  <span className="text-[12.5px] leading-snug text-muted">{r.description}</span>
                </span>
              </label>
              {/* Threshold on its own line, the two channels together on the next, so every card reads the same. */}
              <div className="grid gap-2.5 pl-[25px] text-[13px]">
                {r.threshold !== null ? (
                  <label className="flex items-center gap-1.5 text-fg-2">
                    <span className="sr-only">{r.title} threshold</span>
                    <input
                      type="number"
                      name={`threshold.${r.kind}`}
                      defaultValue={r.threshold}
                      min={r.min}
                      max={r.max}
                      step={r.step}
                      className="!min-h-8 !w-24 !px-2 !py-1 text-right num"
                      aria-label={`${r.title} threshold`}
                    />
                    <span className="text-muted">{r.unit}</span>
                  </label>
                ) : null}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  <span className="text-[12px] text-muted">Send to</span>
                  <label className="check">
                    <input type="checkbox" name={`slack.${r.kind}`} defaultChecked={r.slack} />
                    Slack
                  </label>
                  <label className="check">
                    <input type="checkbox" name={`email.${r.kind}`} defaultChecked={r.email} />
                    Email
                  </label>
                </div>
              </div>
            </li>
          ))}
        </ul>
        <label className="check rounded-[var(--radius-control)] border border-border px-4 py-3">
          <input type="checkbox" name="digestSlack" defaultChecked={digestSlack} />
          <span>
            Also post the weekly digest to Slack{slackConnected ? "" : " (connect Slack under Connections first)"}. Emails go to each member who turned it on for themselves.
          </span>
        </label>
      </fieldset>
      {readOnly ? null : (
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save rules"}
          </Button>
          <FormMessage state={state} />
        </div>
      )}
    </form>
  );
}

/** The signed-in member's own opt-ins. */
export function MyNotificationsForm({ weeklyDigest, alertEmails, email, readOnly }: { weeklyDigest: boolean; alertEmails: boolean; email: string; readOnly: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveMyNotificationsAction, {});
  return (
    <form action={action} className="grid gap-3" data-form="my-notifications">
      <fieldset disabled={readOnly} className="grid gap-2.5">
        <legend className="mb-1 text-[13px] text-muted">
          Sent to <span className="font-medium text-fg">{email}</span>
        </legend>
        <label className="check">
          <input type="checkbox" name="weeklyDigest" defaultChecked={weeklyDigest} />
          Email me the weekly digest (Mondays)
        </label>
        <label className="check">
          <input type="checkbox" name="alertEmails" defaultChecked={alertEmails} />
          Email me alerts
        </label>
      </fieldset>
      {readOnly ? null : (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="quiet" size="sm" disabled={pending}>
            {pending ? "Saving…" : "Save my emails"}
          </Button>
          <FormMessage state={state} />
        </div>
      )}
    </form>
  );
}

export function SendTestButtons({ email, slack }: { email: string | null; slack: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(sendTestDigestAction, {});
  return (
    <form action={action} className="grid gap-2" data-form="send-test">
      <div className="flex flex-wrap gap-2">
        {email ? (
          <Button type="submit" name="to" value="email" variant="quiet" size="sm" disabled={pending}>
            <Send aria-hidden /> Send a test to me
          </Button>
        ) : null}
        {slack ? (
          <Button type="submit" name="to" value="slack" variant="quiet" size="sm" disabled={pending}>
            <Send aria-hidden /> Send a test to Slack
          </Button>
        ) : null}
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function ReplayButton({ id, type, status }: { id: number; type: string; status: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(replayEventAction, {});
  return (
    <form action={action} className="inline-flex flex-col items-end gap-1">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      <Button type="submit" variant="quiet" size="sm" disabled={pending} aria-label={`Replay ${type}`}>
        <RotateCcw aria-hidden /> {pending ? "Replaying…" : "Replay"}
      </Button>
      {state.error || state.message ? (
        <span role="status" className={`max-w-[28ch] text-right text-[12px] leading-snug whitespace-normal ${state.error ? "text-bad" : "text-good"}`}>
          {state.error ?? state.message}
        </span>
      ) : null}
    </form>
  );
}

/** Data health: send one outgoing webhook again now. */
export function RetryDeliveryButton({ id, type }: { id: number; type: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(retryWebhookAction, {});
  return (
    <form action={action} className="inline-flex flex-col items-end gap-1">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="quiet" size="sm" disabled={pending} aria-label={`Retry ${type} now`}>
        <RotateCcw aria-hidden /> {pending ? "Sending…" : "Retry now"}
      </Button>
      {state.error || state.message ? (
        <span role="status" className={`max-w-[28ch] text-right text-[12px] leading-snug whitespace-normal ${state.error ? "text-bad" : "text-good"}`}>
          {state.error ?? state.message}
        </span>
      ) : null}
    </form>
  );
}

/** Data health: start the Stripe customer import now, and check the restricted key's permissions. */
export function StripeImportButtons() {
  const [syncState, sync, syncing] = useActionState<ActionState, FormData>(syncStripeNowAction, {});
  const [keyState, check, checking] = useActionState<ActionState, FormData>(checkStripeKeyAction, {});
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        <form action={sync} data-form="stripe-sync">
          <Button type="submit" variant="quiet" size="sm" disabled={syncing}>
            <RefreshCw aria-hidden /> {syncing ? "Importing…" : "Sync now"}
          </Button>
        </form>
        <form action={check} data-form="stripe-key-check">
          <Button type="submit" variant="quiet" size="sm" disabled={checking}>
            <ShieldCheck aria-hidden /> {checking ? "Checking…" : "Check the key"}
          </Button>
        </form>
      </div>
      <FormMessage state={syncState} />
      <FormMessage state={keyState} />
    </div>
  );
}
