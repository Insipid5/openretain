import { Logo, Sidebar } from "@/components/shell/sidebar";
import { MobileNav } from "@/components/shell/mobile-nav";
import { requireViewer } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const v = await requireViewer();
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      <div data-shell="side" className="hidden border-r border-[var(--nav-border)] bg-[var(--nav-bg)] lg:block">
        <div className="sticky top-0 h-dvh">
          <Sidebar viewer={v} />
        </div>
      </div>
      <MobileNav logo={<Logo />}>
        <Sidebar viewer={v} />
      </MobileNav>
      <main id="main" className="min-w-0 px-4 pt-6 pb-16 sm:px-6 lg:px-10 lg:pt-9">
        <div className="mx-auto max-w-[1320px]">{children}</div>
      </main>
    </div>
  );
}
