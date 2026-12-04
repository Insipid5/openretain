"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

/** Top bar with a slide-over menu below the lg breakpoint. The menu is rendered only while open. */
export function MobileNav({ logo, children }: { logo: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  // Navigating closes the menu (during render, not in an effect).
  const [shownPath, setShownPath] = useState(pathname);
  if (shownPath !== pathname) {
    setShownPath(pathname);
    setOpen(false);
  }
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const iconButton = "grid size-10 place-items-center rounded-[var(--radius-control)] text-[var(--nav-fg)] hover:bg-[var(--nav-hover)] [&_svg]:size-5";
  return (
    <div className="lg:hidden">
      <div data-shell="topbar" className="sticky top-0 z-30 flex h-14 items-center justify-between bg-[var(--nav-bg)] px-4 text-[var(--nav-fg)]">
        <Link href="/" className="rounded-md" aria-label="Overview">
          {logo}
        </Link>
        <button type="button" className={iconButton} aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)}>
          <Menu aria-hidden />
        </button>
      </div>
      {open ? (
        <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-black/45" onClick={() => setOpen(false)} />
          <div data-shell="drawer" className="absolute inset-y-0 left-0 w-[284px] max-w-[86vw] bg-[var(--nav-bg)] shadow-2xl">
            <button type="button" className={`${iconButton} absolute top-3 right-2 z-10`} aria-label="Close menu" onClick={() => setOpen(false)}>
              <X aria-hidden />
            </button>
            {children}
          </div>
        </div>
      ) : null}
    </div>
  );
}
