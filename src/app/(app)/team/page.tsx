import { ShieldCheck, ShieldOff } from "lucide-react";
import { revokeInviteAction } from "@/app/team-actions";
import { InviteForm, MemberControls } from "@/components/forms";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Notice, Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { requireViewer } from "@/lib/auth";
import { listTeam, recentAudit } from "@/lib/data";
import { fmtDate, fmtDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Team" };

export default async function TeamPage() {
  const v = await requireViewer();
  const [team, log] = await Promise.all([listTeam(), recentAudit()]);
  const manage = v.isOwner && v.kind === "user";
  return (
    <>
      <PageHeader editable title="Team" description="Owners manage members and connections, admins change settings, viewers see everything and change nothing." />
      {v.kind === "open" ? (
        <Notice tone="neutral" className="mb-5">
          Accounts are off: set ADMIN_PASSWORD and sign in to create the owner.
        </Notice>
      ) : null}
      <div className="grid gap-5">
        <Panel>
          <PanelHeader
            title={`Members of ${v.workspaceName}`}
            description={v.kind === "demo" ? "Sample members: your own install has owners, admins and viewers, each with optional two-factor sign-in." : undefined}
          />
          <DataTable
            caption="Members"
            empty={{ title: "No members yet", children: "The first owner is created at the first sign-in with ADMIN_PASSWORD." }}
            columns={[
              { key: "name", label: "Name" },
              { key: "email", label: "Email", hideBelow: "lg" },
              { key: "role", label: "Role" },
              { key: "totp", label: "2FA", hideBelow: "md" },
              ...(manage ? [{ key: "actions", label: "", sortable: false }] : []),
            ]}
            rows={team.members.map((m) => ({
              id: m.id,
              cells: {
                name: (
                  <span className="block min-w-0">
                    <span className="font-medium text-fg">{m.name}</span>
                    <span className="block truncate text-[12px] text-muted @lg:hidden">{m.email}</span>
                  </span>
                ),
                email: m.email,
                role: { node: <Badge tone={m.role === "owner" ? "accent" : m.role === "admin" ? "good" : "neutral"}>{m.role}</Badge>, sort: m.role },
                totp: {
                  node: m.totp ? (
                    <span className="inline-flex items-center gap-1 text-good">
                      <ShieldCheck className="size-4" aria-hidden /> on
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-muted">
                      <ShieldOff className="size-4" aria-hidden /> off
                    </span>
                  ),
                  sort: m.totp ? 1 : 0,
                },
                actions: manage ? <MemberControls userId={m.id} role={m.role} self={m.id === v.user?.id} /> : null,
              },
            }))}
          />
        </Panel>
        {manage ? (
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel>
              <PanelHeader title="Invite someone" description="Invitation links work once and expire after seven days." />
              <PanelBody className="grid gap-4">
                <InviteForm />
                {team.invites.length ? (
                  <ul className="grid gap-2 border-t border-border pt-4">
                    {team.invites.map((i) => (
                      <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                        <span className="text-fg-2">
                          {i.email ?? "Link"} · {i.role} · expires {fmtDate(i.expiresAt)}
                        </span>
                        <form action={revokeInviteAction}>
                          <input type="hidden" name="id" value={i.id} />
                          <Button type="submit" variant="link" size="sm">
                            Revoke
                          </Button>
                        </form>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </PanelBody>
            </Panel>
            <Panel>
              <PanelHeader title="Recent activity" description="The audit log: who changed what." />
              <PanelBody>
                <ol className="grid gap-2.5">
                  {log.map((a) => (
                    <li key={a.id} className="grid gap-0.5 border-b border-border pb-2.5 text-[13px] last:border-0">
                      <span className="text-fg">
                        <span className="font-medium">{a.actor}</span> · {a.action}
                      </span>
                      <span className="text-[12px] text-muted">
                        <span className="num">{fmtDateTime(a.at)}</span>
                        {a.detail ? ` · ${a.detail}` : ""}
                      </span>
                    </li>
                  ))}
                </ol>
              </PanelBody>
            </Panel>
          </div>
        ) : null}
      </div>
    </>
  );
}
