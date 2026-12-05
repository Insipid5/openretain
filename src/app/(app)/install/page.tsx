import { CircleCheck, CircleDashed } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { brand } from "@/config/brand";
import { PageHeader } from "@/components/shell/page-header";
import { BrandingForm, LegacyHashesForm, RotateEmbedSecret, RotateKeys } from "@/components/settings-forms";
import { CodeBox } from "@/components/ui/code-box";
import { Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { Steps } from "@/components/ui/steps";
import { requireViewer } from "@/lib/auth";
import { installData } from "@/lib/data";
import { publicOrigin } from "@/lib/public-url";
import { cn } from "@/lib/utils";
import { permissionSentence, WEBHOOK_EVENT_TYPES } from "@/lib/stripe-requirements";

export const dynamic = "force-dynamic";
export const metadata = { title: "Install" };

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12.5px] font-medium", ok ? "bg-good-soft text-good" : "bg-bad-soft text-bad")}>
      {ok ? <CircleCheck className="size-3.5" aria-hidden /> : <CircleDashed className="size-3.5" aria-hidden />}
      {label}: {ok ? "connected" : "missing"}
    </span>
  );
}

export default async function InstallPage() {
  const v = await requireViewer();
  const { settings, secret, stripeConnected, webhookConnected } = await installData();
  const base = publicOrigin(await headers());
  const ws = settings.publicId;
  const snippet = `<script src="${base}/embed.js" data-workspace="${ws}" defer></script>

<!-- A link to your billing portal: if OpenRetain does not answer within
     4 seconds (or embed.js cannot load), the customer cancels there. -->
<a href="{{ your_billing_portal_url }}"
  data-openretain-cancel
  data-customer="{{ stripe_customer_id }}"
  data-hash="{{ openretain_hash }}">
  Cancel subscription
</a>`;
  const node = `// On your server: a link token for this customer, valid for one hour and one cancel session.
import { createHmac, randomBytes } from "node:crypto";
function openretainToken(customer, subscription) {
  const claims = { c: customer, ...(subscription ? { s: subscription } : {}),
    e: Math.floor(Date.now() / 1000) + 3600, n: randomBytes(16).toString("base64url") };
  const body = "t1." + Buffer.from(JSON.stringify(claims)).toString("base64url");
  return body + "." + createHmac("sha256", process.env.OPENRETAIN_SECRET).update(body).digest("base64url");
}
const openretainHash = openretainToken(user.stripeCustomerId);`;
  const python = `import base64, hashlib, hmac, json, os, secrets, time
def b64(b): return base64.urlsafe_b64encode(b).rstrip(b"=").decode()
def openretain_token(customer, subscription=None):
    claims = {"c": customer, "e": int(time.time()) + 3600, "n": secrets.token_urlsafe(16)}
    if subscription: claims["s"] = subscription
    body = "t1." + b64(json.dumps(claims, separators=(",", ":")).encode())
    sig = hmac.new(os.environ["OPENRETAIN_SECRET"].encode(), body.encode(), hashlib.sha256).digest()
    return body + "." + b64(sig)
openretain_hash = openretain_token(user.stripe_customer_id)`;
  const js = `// Or open it from your own code, and react when it closes:
OpenRetain.open({ customer: "cus_...", hash: "...", subscription: "sub_..." });
window.addEventListener("openretain", (e) => {
  if (e.detail === "canceled" || e.detail === "saved") location.reload();
});`;
  const banner = `<!-- Optional: a "payment failed" notice with the update-card link,
     shown only while this customer has a failed payment. -->
<div
  data-openretain-banner
  data-customer="{{ stripe_customer_id }}"
  data-hash="{{ openretain_hash }}"></div>`;
  return (
    <>
      <PageHeader editable title="Install" description="Three steps: connect Stripe, add the script to your cancel button, sign the customer id on your server." />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Panel className="min-w-0 px-5 py-6 sm:px-6">
          <Steps
            label="Install steps"
            items={[
              {
                title: "Connect Stripe",
                body: (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Check ok={stripeConnected} label="API key" />
                      <Check ok={webhookConnected} label="Webhook secret" />
                      <Link href="/connections" className="text-[13px] font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                        Open Connections
                      </Link>
                    </div>
                    <p className="text-[13.5px] text-fg-2" data-testid="key-permissions">
                      Make a restricted key with {permissionSentence()} (nothing else).
                    </p>
                    <p className="text-[13.5px] text-fg-2" data-testid="webhook-events">
                      Add this webhook endpoint in Stripe with these {WEBHOOK_EVENT_TYPES.length} events:{" "}
                      {WEBHOOK_EVENT_TYPES.map((t, i) => (
                        <span key={t}>
                          <code>{t}</code>
                          {i < WEBHOOK_EVENT_TYPES.length - 2 ? ", " : i === WEBHOOK_EVENT_TYPES.length - 2 ? " and " : ":"}
                        </span>
                      ))}
                    </p>
                    <CodeBox code={`${base}/api/stripe/webhook/${ws}`} label="Stripe webhook endpoint" lang="Webhook endpoint" testId="webhook-url" />
                    <p className="text-[13.5px] text-fg-2" data-testid="dunning-settings">
                      In Stripe&apos;s revenue recovery settings, keep Smart Retries on and turn off Stripe&apos;s own emails for failed card payments, so customers get one set of
                      emails.{" "}
                      <a href={`${brand.repo}/blob/main/docs/stripe-dunning.md`} target="_blank" rel="noreferrer" className="font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                        Running alongside Stripe&apos;s dunning settings ↗
                      </a>
                    </p>
                  </>
                ),
              },
              {
                title: "Add the script to your cancel button",
                body: (
                  <>
                    <CodeBox code={snippet} label="Embed snippet" lang="HTML" />
                    <CodeBox code={js} label="JavaScript API" lang="JavaScript" />
                    <CodeBox code={banner} label="Payment banner snippet" lang="HTML" testId="banner-snippet" />
                    <p className="text-[13px] text-muted">
                      No code at all? Send customers a hosted link: <code>{`${base}/flow/start?w=${ws}&c=cus_...&h=<hash>`}</code>
                    </p>
                  </>
                ),
              },
              {
                title: "Sign the customer id on your server",
                body: (
                  <>
                    <dl className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-surface-2/60 p-3.5 text-[13px]">
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <dt className="w-32 shrink-0 text-muted label">Workspace id</dt>
                        <dd>
                          <code data-testid="workspace-id">{ws}</code>
                        </dd>
                      </div>
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                        <dt className="w-32 shrink-0 text-muted label">Embed secret</dt>
                        <dd className="min-w-0">
                          {secret ? (
                            <>
                              <code data-testid="embed-secret" className="break-all">
                                {secret}
                              </code>
                              <span className="mt-1 block text-[12px] text-muted">
                                Keep it on your server, as <code>OPENRETAIN_SECRET</code>.
                              </span>
                            </>
                          ) : (
                            <span className="text-muted">Shown to owners and admins.</span>
                          )}
                        </dd>
                      </div>
                    </dl>
                    <p className="text-[13px] text-fg-2">
                      A link token names the customer (and optionally one subscription), expires (at most 7 days ahead; one hour is plenty) and opens one cancel session. Make a
                      fresh one each time you render the page.
                    </p>
                    <CodeBox code={node} label="Node.js signing" lang="Node.js" />
                    <CodeBox code={python} label="Python signing" lang="Python" />
                    <LegacyHashesForm on={settings.legacyHashes} lastUsed={settings.legacyHashUsedAt ? settings.legacyHashUsedAt.toISOString().slice(0, 16).replace("T", " ") + " UTC" : null} readOnly={!v.canEdit} />
                    {v.isOwner ? <RotateEmbedSecret graceUntil={settings.embedKeyVersion > 0 && settings.previousKeyUntil && settings.previousKeyUntil > new Date() ? settings.previousKeyUntil.toISOString().slice(0, 10) : null} /> : null}
                    {v.isOwner ? <RotateKeys /> : null}
                  </>
                ),
              },
            ]}
          />
        </Panel>
        <div className="grid min-w-0 content-start gap-5">
          <Panel>
            <PanelHeader title="Branding and rules" description="What customers see on the cancel card." />
            <PanelBody>
              <BrandingForm
                readOnly={!v.canEdit}
                brandName={settings.brandName}
                accent={settings.accent ?? ""}
                supportEmail={settings.supportEmail ?? ""}
                oneClickCancel={settings.oneClickCancel}
                poweredBy={settings.poweredBy}
              />
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader title="Scheduled job" />
            <PanelBody className="grid gap-3 text-[13.5px] text-fg-2">
              <p>
                Recovery emails go out when something calls this URL with <code>Authorization: Bearer $CRON_SECRET</code>. Once an hour is enough (Railway cron, GitHub Actions, or <code>crontab</code>).
              </p>
              <CodeBox code={`curl -X POST -H "Authorization: Bearer $CRON_SECRET" ${base}/api/cron`} label="Cron command" lang="Shell" />
            </PanelBody>
          </Panel>
        </div>
      </div>
    </>
  );
}
