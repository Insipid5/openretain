import { PasswordForm, TotpSetup } from "@/components/forms";
import { requireViewer } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Account" };

export default async function AccountPage() {
  const v = await requireViewer();
  if (!v.user) {
    return (
      <>
        <h1>Account</h1>
        <p className="muted">Accounts are off on this server (demo or local development without ADMIN_PASSWORD).</p>
      </>
    );
  }
  return (
    <>
      <h1>Account</h1>
      <p className="muted">
        {v.user.email} · {v.role} of {v.workspaceName}
      </p>
      <section className="panel">
        <h2>Two-factor sign-in</h2>
        <TotpSetup enabled={v.user.totpEnabled} />
      </section>
      <section className="panel">
        <h2>Password</h2>
        <PasswordForm />
      </section>
    </>
  );
}
