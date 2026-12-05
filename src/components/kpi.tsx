import type { KpiItem } from "@/themes/slot-types";
import { themeSlots } from "@/themes/slots";

export type { KpiItem };

/** The headline figures of a page, drawn by the theme's KpiGrid slot (Stamp: ticket stubs). */
export async function KpiGrid({ items, className, columns }: { items: KpiItem[]; className?: string; columns?: 2 | 3 | 4 }) {
  const { KpiGrid: Grid } = await themeSlots();
  return (
    <div className="@container h-full min-w-0">
      <Grid items={items} className={className} columns={columns} />
    </div>
  );
}
