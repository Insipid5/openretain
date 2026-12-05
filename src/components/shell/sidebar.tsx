import { ArrowLeftRight, Building2, ExternalLink, LogOut } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { switchWorkspaceAction } from "@/app/actions";
import { logoutAction } from "@/app/auth-actions";
import { brand } from "@/config/brand";
import type { Viewer } from "@/lib/auth";
import { shellData } from "@/lib/data";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { themeSlots } from "@/themes/slots";
import { Nav } from "./nav";

export async function Logo() {
  const { Mark } = await themeSlots();
  return (
    <span className="inline-flex items-center gap-2.5">
      <Mark />
      <span className="text-[19px] font-semibold tracking-[-0.015em] display">{brand.name}</span>
    </span>
  );
}

/** Coloured sidebar: logo, workspace card (with the switcher), Retain / Recover / Setup, webhook status, account. */
export async function Sidebar({ viewer: v }: { viewer: Viewer }) {
  const { currency, lastWebhookAt, fresh } = await shellData();
  return (
    <aside className="flex h-full flex-col gap-6 overflow-y-auto bg-[var(--nav-bg)] px-3 pt-5 pb-4 text-[var(--nav-fg)]">
      <div className="flex items-center justify-between gap-2 px-2 pr-12 lg:pr-2">
        <Link href="/" className="rounded-md" aria-label={`${brand.name}: Overview`}>
          <Logo />
        </Link>
        {v.kind === "demo" ? <span className="rounded-full bg-[var(--nav-hover)] px-2 py-0.5 text-[11.5px] font-medium ring-1 ring-[var(--nav-hover)]">Demo</span> : null}
      </div>

      <div className="rounded-[var(--radius-control)] border border-[var(--nav-hover)] bg-[var(--nav-hover)] px-2.5 py-2.5" data-testid="workspace-card">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-[calc(var(--radius-control)-2px)] bg-[var(--nav-hover)]">
            <Building2 className="size-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold" title={v.workspaceName}>
              {v.workspaceName}
            </span>
            <span className="block text-[12px] text-[var(--nav-muted)]">
              {currency} · {v.kind === "demo" ? "sample data" : v.workspaces.length > 1 ? `${v.workspaces.length} workspaces` : v.role}
            </span>
          </span>
        </div>
        {v.workspaces.length > 1 ? (
          <form action={switchWorkspaceAction} className="mt-2.5 flex gap-1.5" data-testid="workspace-switcher">
            <select
              name="workspace"
              defaultValue={v.workspaceId}
              aria-label="Workspace"
              className="min-h-8 border-[var(--nav-muted)] bg-[var(--nav-bg)] py-1 text-[13px] text-[var(--nav-fg)]"
            >
              {v.workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <button type="submit" className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[var(--radius-control)] border border-[var(--nav-muted)] px-2.5 text-[12.5px] font-medium hover:bg-[var(--nav-hover)]">
              <ArrowLeftRight className="size-3.5" aria-hidden />
              Switch
            </button>
          </form>
        ) : null}
      </div>

      <Suspense>
        <Nav team={v.isOwner || v.kind === "demo"} account={Boolean(v.user)} />
      </Suspense>

      <div className="mt-auto grid gap-3 border-t border-[var(--nav-hover)] px-2 pt-4">
        <Link href="/data-health" className="flex items-center gap-2 text-[12.5px] text-[var(--nav-muted)] hover:text-[var(--nav-fg)]" data-testid="webhook-status" title="Data health: webhook log and setup checks">
          <span aria-hidden className={cn("inline-block size-2 rounded-full", fresh ? "bg-[#5fe0a0] shadow-[0_0_0_3px_rgb(95_224_160/0.25)]" : lastWebhookAt ? "bg-[#f5c046]" : "bg-[var(--nav-muted)]")} />
          {lastWebhookAt ? `Last Stripe webhook ${relativeTime(lastWebhookAt)}` : "No webhook yet"}
        </Link>
        <div className="flex items-center justify-between gap-2">
          <a href={brand.repo} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded text-[12.5px] text-[var(--nav-muted)] hover:text-[var(--nav-fg)]">
            Source code <ExternalLink className="size-3" aria-hidden />
          </a>
          {v.user ? (
            <form action={logoutAction} className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate text-[12.5px] text-[var(--nav-muted)]" title={v.user.email}>
                {v.user.name}
              </span>
              <button
                type="submit"
                aria-label="Sign out"
                title="Sign out"
                className="grid size-8 place-items-center rounded-[var(--radius-control)] text-[var(--nav-muted)] hover:bg-[var(--nav-hover)] hover:text-[var(--nav-fg)]"
              >
                <LogOut className="size-4" aria-hidden />
              </button>
            </form>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
