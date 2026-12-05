import { Info, Mail, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { LifecycleEditor } from "@/components/lifecycle-editor";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { Notice, Panel, PanelHeader } from "@/components/ui/panel";
import { requireViewer } from "@/lib/auth";
import { lifecycleData } from "@/lib/data";
import { fmtDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Lifecycle emails" };

const TYPE: Record<string, { label: string; tone: "accent" | "warn" | "good" }> = {
  card_expiry_email: { label: "Card expiry", tone: "warn" },
  pause_reminder_email: { label: "Pause ending", tone: "accent" },
  winback_email: { label: "Win-back", tone: "good" },
};

export default async function EmailsPage() {
  const v = await requireViewer();
  const { lifecycle, recent, counts, setup, due, importing } = await lifecycleData();
  const anyOn = lifecycle.cardExpiry.enabled || lifecycle.pauseEnding.enabled || lifecycle.winback.enabled;
  return (
    <>
      <PageHeader editable
        title="Lifecycle emails"
        description={
          <>
            A heads-up before a card expires, a reminder before a pause ends, and a win-back offer after a cancellation; each sent once by the scheduled job, next to the{" "}
            <Link href="/recovery" className="text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
              failed-payment emails
            </Link>
            .
          </>
        }
      />
      {setup.length && anyOn ? (
        <Notice tone="warn" role="status" className="mb-5">
          <TriangleAlert aria-hidden />
          <span>These emails are not going out yet. Set {setup.join("; ")}. See docs/environment.md.</span>
        </Notice>
      ) : null}
      {anyOn ? null : (
        <Notice tone="neutral" role="status" className="mb-5" data-testid="lifecycle-all-off">
          <Mail aria-hidden />
          <span>
            All three emails are off, so connecting Stripe emails nobody. Each card says how many customers it would reach on the next scheduled run; turn on the
            ones you want and save.
          </span>
        </Notice>
      )}
      {importing ? (
        <Notice tone="neutral" role="status" className="mb-5" data-testid="lifecycle-importing">
          <Info aria-hidden />
          <span>
            The first Stripe customer import is still running, so these numbers can still grow. Cards and pauses that were already due when a customer was imported
            are not emailed; later ones are, if the email is on.
          </span>
        </Notice>
      ) : null}
      <LifecycleEditor initial={lifecycle} readOnly={!v.canEdit} sent={counts} due={due} />
      <p className="mt-3 max-w-[75ch] text-[12.5px] text-muted" data-testid="winback-consent">
        Card-expiry and pause emails are service messages about an active subscription. The win-back email is marketing to a former customer: send it only where
        your terms and local law allow it (in the EU and UK, usually to customers who did not object when they signed up). Every win-back email carries a one-click
        unsubscribe link, List-Unsubscribe headers and your postal address; an address that used the link is never sent one again.
      </p>
      <Panel className="mt-6">
        <PanelHeader title="Recently sent" description="The latest lifecycle emails, newest first. Each also shows on the customer's timeline." />
        <DataTable
          caption="Recently sent lifecycle emails"
          pageSize={10}
          initialSort={null}
          empty={{ title: "Nothing sent yet", children: "Emails go out on the next scheduled run once one is due.", icon: <Mail /> }}
          columns={[
            { key: "customer", label: "Customer", width: "22%" },
            { key: "kind", label: "Email", width: "16%" },
            { key: "subject", label: "Subject", hideOnMobile: true },
            { key: "when", label: "Sent", hideOnMobile: true, align: "right", width: "16%" },
          ]}
          rows={recent.map(({ e, name, email }) => ({
            id: e.id,
            cells: {
              customer: {
                node: e.customerId ? (
                  <Link href={`/customers/${e.customerId}`} className="font-medium text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
                    {name || email || "Customer"}
                  </Link>
                ) : (
                  "–"
                ),
                sort: (name || email || "").toLowerCase(),
              },
              kind: { node: <Badge tone={TYPE[e.type]?.tone ?? "neutral"}>{TYPE[e.type]?.label ?? e.type}</Badge>, sort: e.type },
              subject: (
                <span className="block max-w-[52ch] truncate text-fg-2" title={e.detail ?? undefined}>
                  {e.detail ?? "–"}
                </span>
              ),
              when: { node: <span className="text-muted num">{fmtDateTime(e.at)}</span>, sort: e.at.getTime() },
            },
          }))}
        />
      </Panel>
    </>
  );
}
