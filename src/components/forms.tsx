"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import {
  createWorkspaceAction,
  removeConnectionAction,
  saveConnectionAction,
  saveCurrencyAction,
  type ActionState,
} from "@/app/actions";
import { acceptInviteAction, loginAction, verifySecondFactorAction } from "@/app/auth-actions";
import { changePasswordAction, changeRoleAction, confirmTotpAction, disableTotpAction, inviteAction, removeMemberAction, startTotpAction } from "@/app/team-actions";
import type { Provider, ProviderField } from "@/config/providers";
import { pendingDraft } from "@/lib/form-draft";

export function FormMessage({ state }: { state: ActionState }) {
  if (!state.error && !state.message) return null;
  return (
    <div role={state.error ? "alert" : "status"} className={state.error ? "error" : "ok"}>
      <p style={{ margin: 0 }}>{state.error ?? state.message}</p>
      {state.secretOnce?.length ? (
        <pre data-secret-once style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", color: "var(--text)" }}>
          {state.secretOnce.join("\n")}
        </pre>
      ) : null}
    </div>
  );
}

function Submit({ pending, label, readOnly }: { pending: boolean; label: string; readOnly?: boolean }) {
  return (
    <button type="submit" disabled={pending || readOnly}>
      {readOnly ? "Read-only" : pending ? "Saving…" : label}
    </button>
  );
}

export function LoginForm({ bootstrap }: { bootstrap: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(loginAction, {});
  return (
    <form className="stack" action={action} data-form="login">
      {bootstrap ? <p className="muted small">First sign-in: use your email and the ADMIN_PASSWORD set on the server. This creates the owner account.</p> : null}
      <label>
        Email <input name="email" type="email" autoComplete="username" required />
      </label>
      <label>
        Password <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <button type="submit" disabled={pending}>
        Sign in
      </button>
      <FormMessage state={state} />
    </form>
  );
}

export function VerifyForm() {
  const [state, action, pending] = useActionState<ActionState, FormData>(verifySecondFactorAction, {});
  return (
    <form className="stack" action={action} data-form="verify">
      <label>
        Authenticator code <input name="code" inputMode="numeric" autoComplete="one-time-code" required />
      </label>
      <p className="muted small">Lost your phone? Type one of your recovery codes instead.</p>
      <button type="submit" disabled={pending}>
        Continue
      </button>
      <FormMessage state={state} />
    </form>
  );
}

export function AcceptInviteForm({ token, email }: { token: string; email: string | null }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(acceptInviteAction, {});
  return (
    <form className="stack" action={action} data-form="invite">
      <input type="hidden" name="token" value={token} />
      <label>
        Your name <input name="name" autoComplete="name" />
      </label>
      <label>
        Email <input name="email" type="email" defaultValue={email ?? ""} readOnly={Boolean(email)} required />
      </label>
      <label>
        Password (12+ characters, or your existing one) <input name="password" type="password" autoComplete="new-password" required />
      </label>
      <button type="submit" disabled={pending}>
        Join
      </button>
      <FormMessage state={state} />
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
function SecretInput({ field, saved, readOnly }: { field: ProviderField; saved: boolean; readOnly: boolean }) {
  const [changing, setChanging] = useState(!saved);
  useEffect(() => {
    // After an app-update reload the draft names this secret: reopen the field so it can be pasted again.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage exists only after hydration
    if (saved && pendingDraft()?.fields.some((f) => f.name === field.name && f.secret)) setChanging(true);
  }, [saved, field.name]);
  const id = `f-${field.name}`;
  return (
    <div style={{ display: "grid", gap: 4 }}>
      <label htmlFor={id}>{field.label}</label>
      {changing ? (
        <input id={id} name={field.name} type="password" placeholder={field.placeholder} autoComplete="off" required={!saved} disabled={readOnly} />
      ) : (
        <div className="saved">
          <span data-saved-secret={field.name}>•••• saved</span>
          <button type="button" className="link" onClick={() => setChanging(true)} disabled={readOnly}>
            Change
          </button>
        </div>
      )}
      <FieldHelp field={field} />
    </div>
  );
}

export function ConnectionForm({ provider, values, savedSecrets, readOnly }: { provider: Provider; values: Record<string, string>; savedSecrets: string[]; readOnly: boolean }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(saveConnectionAction, {});
  const [rmState, rmAction, rmPending] = useActionState<ActionState, FormData>(removeConnectionAction, {});
  const connected = savedSecrets.length > 0 || Object.keys(values).length > 0;
  return (
    <>
      <form className="stack" action={action} data-form={`connect-${provider.id}`}>
        <input type="hidden" name="provider" value={provider.id} />
        {provider.fields.map((f) =>
          f.kind === "secret" ? (
            <SecretInput key={f.name} field={f} saved={savedSecrets.includes(f.name)} readOnly={readOnly} />
          ) : (
            <div key={f.name} style={{ display: "grid", gap: 4 }}>
              <label htmlFor={`f-${f.name}`}>{f.label}</label>
              <input id={`f-${f.name}`} name={f.name} defaultValue={values[f.name] ?? ""} placeholder={f.placeholder} required disabled={readOnly} />
              <FieldHelp field={f} />
            </div>
          ),
        )}
        <Submit pending={pending} label={connected ? `Reconnect ${provider.name}` : `Connect ${provider.name}`} readOnly={readOnly} />
        {connected ? <p className="muted small">Reconnect keeps what is saved: change only what is new.</p> : null}
        <FormMessage state={state} />
      </form>
      {connected && !readOnly ? (
        <form action={rmAction} style={{ marginTop: 12 }}>
          <input type="hidden" name="provider" value={provider.id} />
          <button type="submit" className="quiet" disabled={rmPending}>
            Remove {provider.name}
          </button>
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
    <div className="row">
      <form action={action} className="row">
        <input type="hidden" name="userId" value={userId} />
        <select name="role" defaultValue={role} aria-label="Role">
          <option value="owner">Owner</option>
          <option value="admin">Admin</option>
          <option value="viewer">Viewer</option>
        </select>
        <button type="submit" className="quiet" disabled={pending}>
          Change
        </button>
      </form>
      {!self ? (
        <form action={rmAction}>
          <input type="hidden" name="userId" value={userId} />
          <button type="submit" className="quiet" disabled={rmPending}>
            Remove
          </button>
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
        <p>Two-factor sign-in is on.</p>
        <label>
          Password, to turn it off <input name="password" type="password" autoComplete="current-password" required />
        </label>
        <button type="submit" className="quiet" disabled={offPending}>
          Turn off two-factor sign-in
        </button>
        <FormMessage state={off} />
      </form>
    );
  }
  return (
    <div className="stack" style={{ display: "grid", gap: 12, maxWidth: 460 }}>
      {!start.ok && !state.ok ? (
        <button type="button" disabled={busy} onClick={() => run(async () => setStart(await startTotpAction()))}>
          Set up two-factor sign-in
        </button>
      ) : null}
      {start.ok && !state.ok ? (
        <>
          <FormMessage state={start} />
          <form className="stack" action={action} data-form="totp">
            <label>
              6-digit code from the app <input name="code" inputMode="numeric" autoComplete="one-time-code" required />
            </label>
            <button type="submit" disabled={pending}>
              Turn on
            </button>
          </form>
        </>
      ) : null}
      <FormMessage state={state.ok ? state : start.error ? start : state} />
    </div>
  );
}
