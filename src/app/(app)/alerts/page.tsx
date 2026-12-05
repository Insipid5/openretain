import { BellRing, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { AlertRulesForm, MyNotificationsForm, SendTestButtons } from "@/components/platform-forms";
import { PageHeader } from "@/components/shell/page-header";
import { Badge, type Tone } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { Pager } from "@/components/ui/pager";
import { Notice, Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import type { AlertKind, Delivery } from "@/db/schema";
import { requireViewer } from "@/lib/auth";
import { alertsData, digestPreview } from "@/lib/data";
import { fmtDateTime, shortDay } from "@/lib/format";
import { ALERT_DEFAULTS, describeRule } from "@/lib/notify/alerts";
import { digestSlipProps } from "@/themes/digest-rows";
import { themeSlots } from "@/themes/slots";

export const dynamic = "force-dynamic";
export const metadata = { title: "Digest & alerts" };

const STATUS: Record<string, { tone: Tone; label: string }> = {
  sent: { tone: "good", label: "Sent" },
  partial: { tone: "warn", label: "Partly sent" },
  failed: { tone: "bad", label: "Failed" },
  skipped: { tone: "neutral", label: "Nowhere to send" },
  sending: { tone: "neutral", label: "Sending" },
};

function deliveredTo(ds: Delivery[]): string {
  if (!ds.length) return "–";
  const emails = ds.filter((d) => d.channel === "email").length;
  const slack = ds.some((d) => d.channel === "slack");
  return [emails ? `${emails} email${emails === 1 ? "" : "s"}` : "", slack ? "Slack" : ""].filter(Boolean).join(" + ");
}

export default async function AlertsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const v = await requireViewer();
  const sp = await searchParams;
  const [data, preview, { DigestSlip }] = await Promise.all([alertsData(Number(sp.page) || 1), digestPreview(), themeSlots()]);
  const demo = v.kind === "demo";
  const now = new Date();
  const missing = demo
    ? []
    : [!data.cronReady && "CRON_SECRET and an hourly call to POST /api/cron", !data.mailReady && "a mail provider (BREVO_API_KEY, RESEND_API_KEY or SMTP_URL, with MAIL_FROM)"].filter(
        (x): x is string => Boolean(x),
      );
  const weekEnd = new Date(preview.week.to.getTime() - 86_400_000).toISOString().slice(0, 10);
  const fromDay = preview.week.from.toISOString().slice(0, 10);

  return (
    <>
      <PageHeader
        editable
        title="Digest & alerts"
        description="A weekly digest by email and Slack, and alerts when something needs a look now: a big customer cancelled, the save rate dropped, payments failed in a burst, or Stripe went quiet."
      />
      {missing.length ? (
        <Notice tone="warn" role="status" className="mb-5">
          <TriangleAlert aria-hidden />
          <span>
            Nothing is sent yet. Set {missing.join(" and ")}.{" "}
            <Link href="/data-health" className="font-medium underline underline-offset-[3px]">
              Data health
            </Link>{" "}
            lists what is missing.
          </span>
        </Notice>
      ) : null}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,440px)_minmax(0,1fr)]">
        <section aria-labelledby="preview-title" className="grid min-w-0 gap-5 xl:sticky xl:top-6">
          <div className="grid min-w-0 gap-3">
            <div className="px-1">
              <h2 id="preview-title" className="text-[16px] font-semibold text-fg">
                Next digest
              </h2>
              <p className="mt-0.5 text-[13px] leading-snug text-muted">
                Week of {shortDay(fromDay)} – {shortDay(weekEnd, true)}. Sent on Monday by the scheduled job, once per week{demo ? "; the demo only shows previews and never sends" : ""}.
              </p>
            </div>
            <DigestSlip {...digestSlipProps(preview.input, preview.subject)} />
            <details className="group px-1 text-[13px]">
              <summary className="cursor-pointer font-medium text-fg-2 select-none hover:text-fg">Plain text, as sent by email and Slack</summary>
              <pre
                className="mt-2 rounded-[var(--radius-control)] border border-border bg-surface-2/60 px-4 py-3 font-mono text-[11.5px] leading-[1.6] break-words whitespace-pre-wrap text-fg"
                tabIndex={0}
                aria-label="Digest as plain text"
              >
                {`Subject: ${preview.subject}\n\n${preview.text}`}
              </pre>
            </details>
          </div>
          <Panel>
            <PanelHeader title="Who gets it" description="Each member decides for themselves. Alerts go to Slack and to members who turned alert emails on, per rule." />
            <PanelBody className="grid gap-4">
              {data.me && "email" in data.me ? (
                <MyNotificationsForm weeklyDigest={data.me.weeklyDigest} alertEmails={data.me.alertEmails} email={data.me.email} readOnly={demo} />
              ) : (
                <p className="text-[13px] text-muted">Emails go to team members. Turn on accounts (ADMIN_PASSWORD) to get them; Slack works without accounts.</p>
              )}
              {data.team.length ? (
                <ul className="grid gap-1.5 border-t border-border pt-3 text-[13px]" aria-label="Team opt-ins">
                  {data.team.map((m) => (
                    <li key={m.userId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <span className="min-w-0 truncate text-fg" title={m.email}>
                        {m.name}
                      </span>
                      <span className="flex gap-1.5">
                        <Badge tone={m.weeklyDigest ? "good" : "neutral"}>{m.weeklyDigest ? "Digest" : "No digest"}</Badge>
                        <Badge tone={m.alertEmails ? "good" : "neutral"}>{m.alertEmails ? "Alerts" : "No alerts"}</Badge>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {v.canEdit ? <SendTestButtons email={v.user?.email ?? null} slack={data.slackConnected} /> : null}
            </PanelBody>
          </Panel>
        </section>

        <div className="grid min-w-0 gap-5">
          <Panel>
            <PanelHeader title="Alert rules" description="Checked on every scheduled run (hourly). Each alert is sent once: a condition that stays true is not repeated." />
            <PanelBody>
              <AlertRulesForm
                readOnly={!v.canEdit}
                digestSlack={data.digestSlack}
                slackConnected={data.slackConnected}
                rules={data.rules.map((r) => {
                  const d = ALERT_DEFAULTS[r.kind as AlertKind];
                  return {
                    ...r,
                    title: d.title,
                    description: describeRule(r.kind, r.threshold, data.currency),
                    unit: d.unit,
                    min: d.min,
                    max: d.max,
                    step: d.step,
                  };
                })}
              />
            </PanelBody>
          </Panel>
        </div>
      </div>
      <Panel id="log" className="mt-5 scroll-mt-6">
        <PanelHeader title="Sent" description="Every digest, alert and test, newest first, and where it went." />
        <DataTable
          caption="Sent digests and alerts"
          initialSort={null}
          testId="alert-log"
          empty={{
            title: "Nothing sent yet",
            children: "Digests go out on Mondays and alerts when a rule fires, once the scheduled job runs.",
            icon: <BellRing />,
          }}
          columns={[
            { key: "when", label: "When", width: "15%", hideBelow: "3xl" },
            { key: "kind", label: "Kind", width: "21%" },
            { key: "subject", label: "Message", hideOnMobile: true, wrap: true },
            { key: "to", label: "To", hideBelow: "2xl", width: "13%" },
            { key: "status", label: "Status", align: "right", width: "130px" },
          ]}
          rows={data.log.map((n) => {
            const s = STATUS[n.status] ?? {
              tone: "neutral" as Tone,
              label: n.status,
            };
            const errors = n.deliveries.filter((d) => !d.ok).map((d) => `${d.to}: ${d.error}`);
            return {
              id: n.id,
              cells: {
                when: {
                  node: <span className="text-muted">{fmtDateTime(n.createdAt, now)}</span>,
                  sort: n.createdAt.getTime(),
                },
                kind: {
                  node: (
                    <span className="grid justify-items-start gap-0.5">
                      {n.kind === "alert" ? (
                        <Badge tone="warn">{ALERT_DEFAULTS[n.alertKind as AlertKind]?.title ?? "Alert"}</Badge>
                      ) : (
                        <Badge tone={n.kind === "digest" ? "accent" : "neutral"}>{n.kind === "digest" ? "Weekly digest" : "Test"}</Badge>
                      )}
                      <span className="text-[11.5px] text-muted @3xl:hidden">
                        {fmtDateTime(n.createdAt, now)}
                        <span className="@2xl:hidden"> · {deliveredTo(n.deliveries)}</span>
                      </span>
                    </span>
                  ),
                  sort: `${n.kind}${n.alertKind ?? ""}`,
                },
                subject: (
                  <span className="line-clamp-2 min-w-[12rem] leading-snug text-fg-2" title={n.subject}>
                    {n.subject}
                  </span>
                ),
                to: <span className="text-fg-2">{deliveredTo(n.deliveries)}</span>,
                status: {
                  node: (
                    <Badge tone={s.tone} dot title={errors.join("\n") || undefined}>
                      {s.label}
                    </Badge>
                  ),
                  sort: n.status,
                },
              },
            };
          })}
        />
        <Pager page={data.page} pageSize={data.pageSize} total={data.total} href={(p) => `/alerts${p > 1 ? `?page=${p}` : ""}#log`} />
      </Panel>
    </>
  );
}
