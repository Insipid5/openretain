import { cn } from "@/lib/utils";
import { CreditCard, Hash, TriangleAlert, Webhook, type LucideIcon } from "lucide-react";
import { ConnectionForm } from "@/components/forms";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Notice, Panel } from "@/components/ui/panel";
import { PROVIDERS } from "@/config/providers";
import { requireViewer } from "@/lib/auth";
import { listConnectionViews, shellData } from "@/lib/data";
import { relativeTime } from "@/lib/format";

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
              {p.id === "stripe" && view.savedSecrets.includes("webhookSecret") && !view.savedSecrets.includes("secretKey") ? (
                <Notice className="mb-4" data-testid="stripe-key-missing">
                  <TriangleAlert aria-hidden />
                  <span>
                    The signing secret is saved but the API key is not. Events arrive, but a customer OpenRetain does not know yet cannot be read from Stripe, so their
                    failed payments and new subscriptions are ignored and get no recovery email. Save the restricted key below.
                  </span>
                </Notice>
              ) : null}
              <ConnectionForm provider={p} values={view.values} savedSecrets={view.savedSecrets} readOnly={!v.canEdit} masks={view.masks} />
            </Panel>
          );
        })}
      </div>
    </>
  );
}
