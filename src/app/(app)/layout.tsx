import Link from "next/link";
import { switchWorkspaceAction } from "@/app/actions";
import { logoutAction } from "@/app/auth-actions";
import { brand } from "@/config/brand";
import { requireViewer } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const v = await requireViewer();
  return (
    <div className="shell">
      <nav className="side" aria-label="Main">
        <Link className="brand" href="/">
          {brand.name}
          {v.kind === "demo" && <span className="badge">Demo</span>}
        </Link>
        {v.workspaces.length > 1 ? (
          <form action={switchWorkspaceAction} className="row" data-testid="workspace-switcher">
            <select name="workspace" defaultValue={v.workspaceId} aria-label="Workspace">
              {v.workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <button type="submit" className="quiet">
              Switch
            </button>
          </form>
        ) : null}
        <Link className="nav" href="/">Overview</Link>
        <Link className="nav" href="/flows">Cancel flows</Link>
        <Link className="nav" href="/feedback">Feedback</Link>
        <Link className="nav" href="/recovery">Failed payments</Link>
        <Link className="nav" href="/customers">Customers</Link>
        <Link className="nav" href="/install">Install</Link>
        <Link className="nav" href="/connections">Connections</Link>
        <Link className="nav" href="/settings">Settings</Link>
        {v.isOwner || v.kind === "demo" ? <Link className="nav" href="/team">Team</Link> : null}
        {v.user ? <Link className="nav" href="/account">Account</Link> : null}
        <div className="foot">
          <span>{v.workspaceName}</span>
          {v.user ? (
            <form action={logoutAction}>
              <button type="submit" className="link">
                Sign out
              </button>
            </form>
          ) : null}
          <a href={brand.repo}>Source code</a>
        </div>
      </nav>
      <main>{children}</main>
    </div>
  );
}
