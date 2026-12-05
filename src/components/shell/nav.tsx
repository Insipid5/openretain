"use client";

import {
  Activity,
  BellRing,
  Cable,
  Code2,
  CircleUser,
  CreditCard,
  LayoutDashboard,
  Lightbulb,
  MailCheck,
  MessageSquareQuote,
  PackageOpen,
  Settings2,
  ShieldHalf,
  Siren,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";

interface Item {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Carries ?range / ?from / ?to to this page (report pages). */
  carry?: boolean;
}

const RETAIN: Item[] = [
  { href: "/", label: "Overview", icon: LayoutDashboard, carry: true },
  { href: "/why", label: "Why churn changed", icon: Lightbulb, carry: true },
  { href: "/flows", label: "Cancel flows", icon: ShieldHalf },
  { href: "/feedback", label: "Feedback", icon: MessageSquareQuote, carry: true },
  { href: "/customers", label: "Customers", icon: Users },
  { href: "/alerts", label: "Digest & alerts", icon: BellRing },
];
const RECOVER: Item[] = [
  { href: "/recovery", label: "Failed payments", icon: CreditCard, carry: true },
  { href: "/emails", label: "Lifecycle emails", icon: MailCheck },
];
const SETUP: Item[] = [
  { href: "/install", label: "Install", icon: PackageOpen },
  { href: "/connections", label: "Connections", icon: Cable },
  { href: "/data-health", label: "Data health", icon: Activity },
  { href: "/safety", label: "Safety", icon: Siren },
  { href: "/developers", label: "API & MCP", icon: Code2 },
  { href: "/settings", label: "Settings", icon: Settings2 },
];

function withRange(href: string, params: URLSearchParams) {
  const keep = new URLSearchParams();
  for (const k of ["range", "from", "to"]) {
    const v = params.get(k);
    if (v) keep.set(k, v);
  }
  const q = keep.toString();
  return q ? `${href}?${q}` : href;
}

/** The main navigation: Retain, Recover, Setup. Team shows for owners (and in the demo), Account for signed-in users. */
export function Nav({ team, account }: { team: boolean; account: boolean }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const setup = [...SETUP, ...(team ? [{ href: "/team", label: "Team", icon: UsersRound }] : []), ...(account ? [{ href: "/account", label: "Account", icon: CircleUser }] : [])];
  const groups: [string, Item[]][] = [
    ["Retain", RETAIN],
    ["Recover", RECOVER],
    ["Setup", setup],
  ];
  return (
    <nav aria-label="Main" className="grid gap-5">
      {groups.map(([title, items]) => (
        <div key={title}>
          <p className="mb-1.5 px-2.5 text-[11px] font-semibold tracking-[0.08em] text-[var(--nav-muted)] uppercase">{title}</p>
          <ul className="grid gap-0.5">
            {items.map((l) => {
              const active = l.href === "/" ? pathname === "/" : pathname === l.href || pathname.startsWith(`${l.href}/`);
              const Icon = l.icon;
              return (
                <li key={l.href}>
                  <Link
                    href={l.carry ? withRange(l.href, params) : l.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex h-9 items-center gap-2.5 rounded-[var(--radius-control)] px-2.5 text-[14px] text-[var(--nav-muted)] transition-colors hover:bg-[var(--nav-hover)] hover:text-[var(--nav-fg)]",
                      active && "bg-[var(--nav-active-bg)] font-semibold text-[var(--nav-active-fg)] hover:bg-[var(--nav-active-bg)] hover:text-[var(--nav-active-fg)]",
                    )}
                  >
                    <Icon className="size-4 shrink-0 opacity-90" aria-hidden />
                    {l.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
