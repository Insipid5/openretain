import { revokeInviteAction } from "@/app/team-actions";
import { InviteForm, MemberControls } from "@/components/forms";
import { requireViewer } from "@/lib/auth";
import { listTeam, recentAudit } from "@/lib/data";

export const dynamic = "force-dynamic";
export const metadata = { title: "Team" };

export default async function TeamPage() {
  const v = await requireViewer();
  const [team, log] = await Promise.all([listTeam(), recentAudit()]);
  return (
    <>
      <h1>Team</h1>
      {v.kind !== "user" ? (
        <p className="muted">{v.kind === "demo" ? "The demo has no accounts. Your own install has owners, admins and viewers, each with optional two-factor sign-in." : "Accounts are off: set ADMIN_PASSWORD and sign in to create the owner."}</p>
      ) : null}
      <section className="panel">
        <h2>Members of {v.workspaceName}</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>2FA</th>
                {v.isOwner && v.kind === "user" ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {team.members.map((m) => (
                <tr key={m.id}>
                  <td>{m.name}</td>
                  <td>{m.email}</td>
                  <td>{m.role}</td>
                  <td>{m.totp ? "on" : "off"}</td>
                  {v.isOwner && v.kind === "user" ? (
                    <td>
                      <MemberControls userId={m.id} role={m.role} self={m.id === v.user?.id} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {v.isOwner && v.kind === "user" ? (
        <>
          <section className="panel">
            <h2>Invite someone</h2>
            <InviteForm />
            {team.invites.length ? (
              <ul>
                {team.invites.map((i) => (
                  <li key={i.id}>
                    {i.email ?? "link"} · {i.role} · expires {i.expiresAt.toISOString().slice(0, 10)}{" "}
                    <form action={revokeInviteAction} style={{ display: "inline" }}>
                      <input type="hidden" name="id" value={i.id} />
                      <button type="submit" className="link">
                        Revoke
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
          <section className="panel">
            <h2>Recent activity</h2>
            <ul className="small">
              {log.map((a) => (
                <li key={a.id}>
                  {a.at.toISOString().slice(0, 16).replace("T", " ")} · {a.actor} · {a.action}
                  {a.detail ? ` · ${a.detail}` : ""}
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </>
  );
}
