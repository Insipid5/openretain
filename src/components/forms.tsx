"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import {
  createWorkspaceAction,
  removeConnectionAction,
  saveConnectionAction,
  saveCurrencyAction,
  type ActionState,
} from "@/app/actions";
import { acceptInviteAction, loginAction, setupAction, verifySecondFactorAction } from "@/app/auth-actions";
import { changePasswordAction, changeRoleAction, confirmTotpAction, disableTotpAction, inviteAction, removeMemberAction, startTotpAction } from "@/app/team-actions";
import type { Provider, ProviderField } from "@/config/providers";
import { pendingDraft } from "@/lib/form-draft";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function FormMessage({ state }: { state: ActionState }) {
  if (!state.error && !state.message) return null;
  return (
    <div
      role={state.error ? "alert" : "status"}
      className={cn("rounded-[var(--radius-control)] px-3 py-2 text-[13px] leading-snug", state.error ? "bg-bad-soft text-bad" : "bg-good-soft text-good")}
    >
      <p>{state.error ?? state.message}</p>
      {state.secretOnce?.length ? (
        <pre data-secret-once className="mt-2 rounded-[var(--radius-control)] bg-surface px-3 py-2 font-mono text-[12px] break-all whitespace-pre-wrap text-fg">
          {state.secretOnce.join("\n")}
        </pre>
      ) : null}
    </div>
  );
}

/** The form's save button; read-only viewers get none (one banner under the page header explains why). */
function Submit({ pending, label, readOnly }: { pending: boolean; label: string; readOnly?: boolean }) {
  if (readOnly) return null;
  return (
    <Button type="submit" disabled={pending} className="justify-self-start">
      {pending ? "Saving…" : label}
    </Button>
  );
}

export function LoginForm({ bootstrap }: { bootstrap: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(loginAction, {});
  return (
    <form className="stack" action={action} data-form="login">
      {bootstrap ? <p className="hint">First sign-in: use your email and the ADMIN_PASSWORD set on the server. This creates the owner account.</p> : null}
      {/* Errors sit above the first field, where the eye starts again after a failed attempt. */}
      <FormMessage state={state} />
      <label>
        Email <input name="email" type="email" autoComplete="username" required />
      </label>
      <label>
        Password <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <Button type="submit" size="lg" disabled={pending}>
        Sign in
      </Button>
    </form>
  );
}

/** First-owner setup with the setup token from the server log (or SETUP_TOKEN). Shown only while no account exists. */
export function SetupForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(setupAction, {});
  return (
    <form className="stack" action={action} data-form="setup">
      <p className="hint">
        This server has no accounts yet. Enter the one-time setup token from the server log (or the SETUP_TOKEN you set) to create the owner account. Setup closes once the owner exists.
      </p>
      <FormMessage state={state} />
      <label>
        Setup token <input name="token" autoComplete="off" required />
      </label>
      <label>
        Your name <input name="name" autoComplete="name" />
      </label>
      <label>
        Email <input name="email" type="email" autoComplete="username" required />
      </label>
      <label>
        New password <input name="password" type="password" autoComplete="new-password" required minLength={12} />
      </label>
      <Button type="submit" size="lg" disabled={pending}>
        Create the owner account
      </Button>
    </form>
  );
}

export function VerifyForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(verifySecondFactorAction, {});
  return (
    <form className="stack" action={action} data-form="verify">
      <FormMessage state={state} />
      <label>
        Authenticator code <input name="code" inputMode="numeric" autoComplete="one-time-code" required />
      </label>
      <p className="hint">Lost your phone? Type one of your recovery codes instead.</p>
      <Button type="submit" size="lg" disabled={pending}>
        Continue
      </Button>
    </form>
  );
}

export function AcceptInviteForm({ token, email }: { token: string; email: string | null }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(acceptInviteAction, {});
  return (
    <form className="stack" action={action} data-form="invite">
      <input type="hidden" name="token" value={token} />
      <FormMessage state={state} />
      <label>
        Your name <input name="name" autoComplete="name" />
      </label>
      <label>
        Email <input name="email" type="email" defaultValue={email ?? ""} readOnly={Boolean(email)} required />
      </label>
      <label>
        Password (12+ characters, or your existing one) <input name="password" type="password" autoComplete="new-password" required />
      </label>
      <Button type="submit" size="lg" disabled={pending}>
        Join
      </Button>
    </form>
  );
}

/** "Where do I find this?": exact steps with deep links, closed by default, rendered only when opened. */
export function FieldHelp({ field }: { field: ProviderField }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="help" data-help={field.name} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Where do I find this?</summary>
      {open ? (
        <ol>
          {field.help.map((s, i) => (
            <li key={i}>
              {s.text}
              {s.href ? (
                <>
                  {" "}
                  <a href={s.href} target="_blank" rel="noopener noreferrer">
                    {s.linkText ?? "Open"}
                  </a>
                </>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </details>
  );
}

/** A saved secret: masked; "Change" opens an empty field. Left empty, the saved secret is kept. */
function SecretInput({ field, saved, readOnly, mask }: { field: ProviderField; saved: boolean; readOnly: boolean; mask?: string }) {
  const [changing, setChanging] = useState(!saved);
  // The same field can get another `saved` without remounting (Remove, or a workspace switch on this page): an unsaved
  // secret is always an open field, never "•••• saved".
  const [wasSaved, setWasSaved] = useState(saved);
  if (wasSaved !== saved) {
    setWasSaved(saved);
    setChanging(!saved);
  }
  useEffect(() => {
    // After an app-update reload the draft names this secret: reopen the field so it can be pasted again.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage exists only after hydration
    if (saved && pendingDraft()?.fields.some((f) => f.name === field.name && f.secret)) setChanging(true);
  }, [saved, field.name]);
  const id = `f-${field.name}`;
  return (
    <div className="field">
      <label htmlFor={id}>{field.label}</label>
      {changing ? (
        <input id={id} name={field.name} type="password" placeholder={field.placeholder} autoComplete="off" required={!saved && !field.optional} disabled={readOnly} />
      ) : (
        <div className="flex min-h-9 items-center justify-between gap-2 rounded-[var(--radius-control)] border border-dashed border-border-strong bg-surface-2 px-3 py-1.5 font-mono text-[12.5px] text-muted">
          <span data-saved-secret={field.name} className="min-w-0 truncate">
            {mask ?? "•••• saved"}
          </span>
          {readOnly ? null : (
            <Button type="button" variant="link" size="sm" onClick={() => setChanging(true)}>
              Change
            </Button>
          )}
        </div>
      )}
      <FieldHelp field={field} />
    </div>
  );
}

export function ConnectionForm({ provider, values, savedSecrets, readOnly, masks }: { provider: Provider; values: Record<string, string>; savedSecrets: string[]; readOnly: boolean; masks?: Record<string, string> }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveConnectionAction, {});
  const [rmState, rmAction, rmPending] = useActionState<ActionState, FormData>(removeConnectionAction, {});
  const connected = savedSecrets.length > 0 || Object.keys(values).length > 0;
  return (
    <>
      <form className="stack" action={action} data-form={`connect-${provider.id}`}>
        <input type="hidden" name="provider" value={provider.id} />
        {provider.fields.map((f) =>
          f.kind === "secret" ? (
            <SecretInput key={f.name} field={f} saved={savedSecrets.includes(f.name)} readOnly={readOnly} mask={masks?.[f.name]} />
          ) : (
            <div key={f.name} className="field">
              <label htmlFor={`f-${f.name}`}>{f.label}</label>
              <input id={`f-${f.name}`} name={f.name} defaultValue={values[f.name] ?? ""} placeholder={f.placeholder} required disabled={readOnly} />
              <FieldHelp field={f} />
            </div>
          ),
        )}
        <Submit pending={pending} label={connected ? `Reconnect ${provider.name}` : `Connect ${provider.name}`} readOnly={readOnly} />
        {connected && !readOnly ? <p className="hint">Reconnect keeps what is saved: change only what is new.</p> : null}
        <FormMessage state={state} />
      </form>
      {connected && !readOnly ? (
        <form action={rmAction} className="mt-4 grid justify-items-start gap-2">
          <input type="hidden" name="provider" value={provider.id} />
          <Button type="submit" variant="danger" size="sm" disabled={rmPending}>
            Remove {provider.name}
          </Button>
          <FormMessage state={rmState} />
        </form>
      ) : null}
    </>
  );
}

export function CurrencyForm({ currency, reporting, rates, isOwner, readOnly }: { currency: string; reporting: string; rates: string; isOwner: boolean; readOnly: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveCurrencyAction, {});
  return (
    <form className="stack" action={action} data-form="currency">
      <label>
        Currency of this workspace <input name="currency" defaultValue={currency} maxLength={3} required disabled={readOnly} />
      </label>
      {isOwner ? (
        <>
          <label>
            Reporting currency (totals across workspaces and accounts) <input name="reporting" defaultValue={reporting} maxLength={3} required disabled={readOnly} />
          </label>
          <label>
            Rates into the reporting currency <input name="rates" defaultValue={rates} placeholder="EUR=1.08, RSD=0.0092" disabled={readOnly} />
          </label>
        </>
      ) : null}
      <Submit pending={pending} label="Save" readOnly={readOnly} />
      <FormMessage state={state} />
    </form>
  );
}

export function WorkspaceForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(createWorkspaceAction, {});
  return (
    <form className="stack" action={action} data-form="workspace">
      <label>
        Name <input name="name" required maxLength={60} />
      </label>
      <label>
        Currency <input name="currency" defaultValue="USD" maxLength={3} required />
      </label>
      <Submit pending={pending} label="Add workspace" />
      <FormMessage state={state} />
    </form>
  );
}

export function InviteForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(inviteAction, {});
  return (
    <form className="stack" action={action} data-form="invite-member">
      <label>
        Email (optional: leave empty to get a link to send yourself) <input name="email" type="email" />
      </label>
      <label>
        Role
        <select name="role" defaultValue="viewer">
          <option value="viewer">Viewer: sees everything, changes nothing</option>
          <option value="admin">Admin: also changes settings and connections</option>
        </select>
      </label>
      <Submit pending={pending} label="Create invitation" />
      <FormMessage state={state} />
    </form>
  );
}

export function MemberControls({ userId, role, self }: { userId: number; role: string; self: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(changeRoleAction, {});
  const [rm, rmAction, rmPending] = useActionState<ActionState, FormData>(removeMemberAction, {});
  return (
    <div className="flex flex-wrap items-center gap-2">
      <form action={action} className="flex items-center gap-2">
        <input type="hidden" name="userId" value={userId} />
        <select name="role" defaultValue={role} aria-label="Role" className="w-auto">
          <option value="owner">Owner</option>
          <option value="admin">Admin</option>
          <option value="viewer">Viewer</option>
        </select>
        <Button type="submit" variant="quiet" size="sm" disabled={pending}>
          Change
        </Button>
      </form>
      {!self ? (
        <form action={rmAction}>
          <input type="hidden" name="userId" value={userId} />
          <Button type="submit" variant="danger" size="sm" disabled={rmPending}>
            Remove
          </Button>
        </form>
      ) : null}
      <FormMessage state={state.error || state.message ? state : rm} />
    </div>
  );
}

export function PasswordForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(changePasswordAction, {});
  return (
    <form className="stack" action={action} data-form="password">
      <label>
        Current password <input name="current" type="password" autoComplete="current-password" required />
      </label>
      <label>
        New password (12+ characters) <input name="next" type="password" autoComplete="new-password" required />
      </label>
      <Submit pending={pending} label="Change password" />
      <FormMessage state={state} />
    </form>
  );
}

export function TotpSetup({ enabled }: { enabled: boolean }) {
  const [start, setStart] = useState<ActionState>({});
  const [busy, run] = useTransition();
  const [state, action, pending] = useActionState<ActionState, FormData>(confirmTotpAction, {});
  const [off, offAction, offPending] = useActionState<ActionState, FormData>(disableTotpAction, {});
  if (enabled && !state.ok) {
    return (
      <form className="stack" action={offAction} data-form="totp-off">
        <p className="text-[13.5px] text-good">Two-factor sign-in is on.</p>
        <label>
          Password, to turn it off <input name="password" type="password" autoComplete="current-password" required />
        </label>
        <Button type="submit" variant="danger" disabled={offPending} className="justify-self-start">
          Turn off two-factor sign-in
        </Button>
        <FormMessage state={off} />
      </form>
    );
  }
  return (
    <div className="stack">
      {!start.ok && !state.ok ? (
        <Button type="button" disabled={busy} onClick={() => run(async () => setStart(await startTotpAction()))} className="justify-self-start">
          Set up two-factor sign-in
        </Button>
      ) : null}
      {start.ok && !state.ok ? (
        <>
          <FormMessage state={start} />
          <form className="stack" action={action} data-form="totp">
            <label>
              6-digit code from the app <input name="code" inputMode="numeric" autoComplete="one-time-code" required />
            </label>
            <Button type="submit" disabled={pending} className="justify-self-start">
              Turn on
            </Button>
          </form>
        </>
      ) : null}
      <FormMessage state={state.ok ? state : start.error ? start : state} />
    </div>
  );
}
