import { TriangleAlert } from "lucide-react";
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
  const { lifecycle, recent, counts, setup } = await lifecycleData();
  const anyOn = lifecycle.cardExpiry.enabled || lifecycle.pauseEnding.enabled || lifecycle.winback.enabled;
  return (
    <>
      <PageHeader
        title="Lifecycle emails"
        description={
          <>
            Emails that stop churn before it starts, next to the{" "}
            <Link href="/recovery" className="text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current">
              failed-payment emails
            </Link>
            : a heads-up before a card expires, a reminder before a pause ends, and a win-back offer after a cancellation. Sent by the scheduled job, each once. Placeholders: <code>{"{name}"}</code>{" "}
            <code>{"{brand}"}</code> <code>{"{link}"}</code> <code>{"{date}"}</code>.
          </>
        }
      />
      {setup.length && anyOn ? (
        <Notice tone="warn" role="status" className="mb-5">
          <TriangleAlert aria-hidden />
          <span>These emails are not going out yet. Set {setup.join("; ")}. See docs/environment.md.</span>
        </Notice>
      ) : null}
      <LifecycleEditor initial={lifecycle} readOnly={!v.canEdit} sent={counts} />
      <Panel className="mt-6">
        <PanelHeader title="Recently sent" description="The latest lifecycle emails, newest first. Each also shows on the customer's timeline." />
        <DataTable
          caption="Recently sent lifecycle emails"
          maxHeight={560}
          initialSort={null}
          empty="Nothing sent yet. Emails go out on the next scheduled run once one is due."
          columns={[
            { key: "customer", label: "Customer" },
            { key: "kind", label: "Email" },
            { key: "subject", label: "Subject", hideOnMobile: true },
            { key: "when", label: "Sent", hideOnMobile: true },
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
              subject: <span className="text-fg-2">{e.detail ?? "–"}</span>,
              when: { node: <span className="whitespace-nowrap text-muted num">{fmtDateTime(e.at)}</span>, sort: e.at.getTime() },
            },
          }))}
        />
      </Panel>
    </>
  );
}
