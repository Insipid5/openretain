import { cn } from "@/lib/utils";
import { CreditCard, Hash, Webhook, type LucideIcon } from "lucide-react";
import { ConnectionForm } from "@/components/forms";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { PROVIDERS } from "@/config/providers";
import { requireViewer } from "@/lib/auth";
import { listConnectionViews, shellData } from "@/lib/data";
import { relativeTime } from "@/lib/format";
import { featurePermissionText, keyAccess, STRIPE_FEATURES, type KeyAccess } from "@/lib/stripe-requirements";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connections" };

const ICON: Record<string, LucideIcon> = { stripe: CreditCard, slack: Hash, webhook: Webhook };

export default async function ConnectionsPage() {
  const v = await requireViewer();
  const [views, { lastWebhookAt }] = await Promise.all([listConnectionViews(), shellData()]);
  return (
    <>
      <PageHeader editable title="Connections" description="Secrets are encrypted with AES-256-GCM and never shown again. Everything else you typed is kept, so a reconnect only asks for what changed." />
      {/* Stripe is the one that matters: full width on top, the two notifications side by side under it. */}
      <div className="grid gap-5 lg:grid-cols-2">
        {PROVIDERS.map((p) => {
          const view = views.find((x) => x.provider === p.id)!;
          const Icon = ICON[p.id] ?? Webhook;
          const saved = view.status !== "none";
          return (
            <Panel key={p.id} data-provider={p.id} className={cn("min-w-0 px-5 pt-5 pb-5", p.id === "stripe" && "lg:col-span-2")}>
              <div className="mb-4 flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-[var(--radius-control)] bg-surface-2 text-fg ring-1 ring-border">
                  <Icon className="size-5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="flex flex-wrap items-center gap-2 text-[16px] font-semibold text-fg">
                    {p.name}
                    <Badge tone={saved ? "good" : "neutral"} dot>
                      {saved ? "Connected" : "Not connected"}
                    </Badge>
                  </h2>
                  {saved && p.id === "stripe" && lastWebhookAt ? <p className="mt-0.5 text-[12.5px] font-medium text-good">Last event {relativeTime(lastWebhookAt)}</p> : null}
                  <p className="mt-0.5 text-[13px] text-muted">{p.description}</p>
                </div>
              </div>
              <ConnectionForm provider={p} values={view.values} savedSecrets={view.savedSecrets} readOnly={!v.canEdit} masks={view.masks} />
              {p.id === "stripe" ? <StripeFeatures access={keyAccess(view.savedSecrets)} /> : null}
            </Panel>
          );
        })}
      </div>
    </>
  );
}

/** Which key and permissions each feature needs, and whether it runs with the keys saved (least privilege). */
function StripeFeatures({ access }: { access: KeyAccess }) {
  return (
    <section className="mt-6 border-t border-border pt-5" data-testid="stripe-features" data-access={access}>
      <h3 className="text-[14px] font-semibold text-fg">What each feature needs</h3>
      <p className="mt-1 text-[13px] text-muted">
        The read-only key is enough for the features marked read. Leave the write key out and the write features stay off (the Safety page shows them as off), so OpenRetain can run read-only next to your current tool.
      </p>
      <ul className="mt-3 grid gap-2">
        {STRIPE_FEATURES.map((f) => {
          const on = access === "write" || (access === "read" && f.key === "read");
          return (
            <li key={f.id} data-feature={f.id} data-on={on} className="grid gap-1 rounded-[var(--radius-control)] bg-surface-2 px-3 py-2 ring-1 ring-border sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-fg">{f.name}</p>
                <p className="text-[12.5px] text-muted">
                  {f.key === "write" ? "Write key" : "Read-only key (or the write key)"} · {featurePermissionText(f)}
                </p>
              </div>
              <Badge tone={on ? "good" : access === "read" ? "warn" : "neutral"} dot>
                {on ? "On" : access === "read" ? "Off: needs the write key" : "Needs a key"}
              </Badge>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
