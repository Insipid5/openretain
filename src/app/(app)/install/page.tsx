import { headers } from "next/headers";
import Link from "next/link";
import { BrandingForm, RotateKeys } from "@/components/settings-forms";
import { requireViewer } from "@/lib/auth";
import { installData } from "@/lib/data";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "Install" };

async function origin() {
  if (env.publicUrl) return env.publicUrl;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

export default async function InstallPage() {
  const v = await requireViewer();
  const { settings, secret, stripeConnected, webhookConnected } = await installData();
  const base = await origin();
  const ws = settings.publicId;
  const snippet = `<script src="${base}/embed.js" data-workspace="${ws}" defer></script>

<button
  data-openretain-cancel
  data-customer="{{ stripe_customer_id }}"
  data-hash="{{ openretain_hash }}">
  Cancel subscription
</button>`;
  const node = `// On your server: sign the Stripe customer id with your embed secret.
import { createHmac } from "node:crypto";
const openretainHash = createHmac("sha256", process.env.OPENRETAIN_SECRET)
  .update(user.stripeCustomerId)
  .digest("hex");`;
  const python = `import hmac, hashlib, os
openretain_hash = hmac.new(os.environ["OPENRETAIN_SECRET"].encode(),
                           user.stripe_customer_id.encode(), hashlib.sha256).hexdigest()`;
  const js = `// Or open it from your own code, and react when it closes:
OpenRetain.open({ customer: "cus_...", hash: "...", subscription: "sub_..." });
window.addEventListener("openretain", (e) => {
  if (e.detail === "canceled" || e.detail === "saved") location.reload();
});`;
  return (
    <>
      <h1>Install</h1>
      <p className="muted">Three steps: connect Stripe, add the script to your cancel button, sign the customer id on your server.</p>

      <section className="panel">
        <h2>1. Connect Stripe</h2>
        <p style={{ margin: 0 }}>
          API key: <span className={`pill ${stripeConnected ? "active" : "canceled"}`}>{stripeConnected ? "connected" : "missing"}</span> · Webhook secret:{" "}
          <span className={`pill ${webhookConnected ? "active" : "canceled"}`}>{webhookConnected ? "connected" : "missing"}</span> · <Link href="/connections">Connections</Link>
        </p>
        <p className="small">
          Stripe webhook endpoint (events <code>invoice.payment_failed</code>, <code>invoice.paid</code>, <code>customer.subscription.updated</code>, <code>customer.subscription.deleted</code>, <code>payment_method.attached</code>):
        </p>
        <pre className="code" data-testid="webhook-url">{`${base}/api/stripe/webhook/${ws}`}</pre>
      </section>

      <section className="panel">
        <h2>2. Add the script to your cancel button</h2>
        <pre className="code">{snippet}</pre>
        <pre className="code">{js}</pre>
        <p className="small muted">
          No code at all? Send customers a hosted link: <code>{`${base}/flow/start?w=${ws}&c=cus_...&h=<hash>`}</code>
        </p>
      </section>

      <section className="panel">
        <h2>3. Sign the customer id on your server</h2>
        <p className="small">
          Workspace id: <code data-testid="workspace-id">{ws}</code>
        </p>
        {secret ? (
          <p className="small">
            Embed secret (keep it on your server, as <code>OPENRETAIN_SECRET</code>): <code data-testid="embed-secret">{secret}</code>
          </p>
        ) : (
          <p className="small muted">The embed secret is shown to owners and admins.</p>
        )}
        <pre className="code">{node}</pre>
        <pre className="code">{python}</pre>
        {v.isOwner ? <RotateKeys /> : null}
      </section>

      <section className="panel">
        <h2>Branding and rules</h2>
        <BrandingForm
          readOnly={!v.canEdit}
          brandName={settings.brandName}
          accent={settings.accent ?? ""}
          supportEmail={settings.supportEmail ?? ""}
          oneClickCancel={settings.oneClickCancel}
          poweredBy={settings.poweredBy}
        />
      </section>

      <section className="panel">
        <h2>Scheduled job</h2>
        <p className="small" style={{ margin: 0 }}>
          Recovery emails go out when something calls <code>{`${base}/api/cron`}</code> with <code>Authorization: Bearer $CRON_SECRET</code>. Once an hour is enough (Railway cron, GitHub Actions, or <code>crontab</code>).
        </p>
      </section>
    </>
  );
}
