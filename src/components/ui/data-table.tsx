"use client";

import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { isValidElement, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { EmptyState, type EmptyStateProps } from "./empty-state";
import { Pager } from "./pager";

export interface Column {
  key: string;
  label: string;
  /** Right-aligned, tabular figures. */
  numeric?: boolean;
  /** False for columns that make no sense to sort (actions). */
  sortable?: boolean;
  hint?: string;
  /** Hidden below 640 px (secondary columns), so phones keep the essentials without scrolling. */
  hideOnMobile?: boolean;
  /**
   * Hidden while the table's own box is narrower than this container size (Tailwind @-sizes: lg = 512px,
   * xl = 576px, 2xl = 672px, 3xl = 768px, 4xl = 896px). Low-value columns go first, so money and status
   * always fit without a sideways scroll.
   */
  hideBelow?: keyof typeof HIDE_BELOW;
  /** Cells stay on one line unless the column allows wrapping (long text, badge lists). */
  wrap?: boolean;
  /** Right-aligned without the number face (dates, relative times at the end of a row). */
  align?: "right";
  /** Column width, e.g. "30%". */
  width?: string;
  className?: string;
}

/** A cell: what to show (any server-rendered node) and what to sort by. */
export interface Cell {
  node: ReactNode;
  sort?: number | string | null;
}

export interface Row {
  id: string | number;
  cells: Record<string, Cell | ReactNode>;
}

const HIDE_BELOW = {
  md: "@max-md:hidden",
  lg: "@max-lg:hidden",
  xl: "@max-xl:hidden",
  "2xl": "@max-2xl:hidden",
  "3xl": "@max-3xl:hidden",
  "4xl": "@max-4xl:hidden",
  "5xl": "@max-5xl:hidden",
} as const;

const hideCls = (c: Column) => cn(c.hideOnMobile && "max-sm:hidden", c.hideBelow && HIDE_BELOW[c.hideBelow]);

/**
 * A table box clips sideways overflow (no scroll container, so the sticky header follows the window). Only
 * when the columns really do not fit does it become a scroller (data-scroll), with data-more="right|left|both"
 * so CSS fades the edge that hides columns.
 */
function useScrollHint<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      if (max > 1) el.dataset.scroll = "";
      else if (!el.style.maxHeight) delete el.dataset.scroll;
      const right = max > 1 && el.scrollLeft < max - 1;
      const left = max > 1 && el.scrollLeft > 1;
      const v = right && left ? "both" : right ? "right" : left ? "left" : "";
      if (v) el.dataset.more = v;
      else delete el.dataset.more;
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, []);
  return ref;
}

const isCell = (c: unknown): c is Cell => typeof c === "object" && c !== null && "node" in c;
const sortValue = (c: Cell | ReactNode | undefined) => (isCell(c) ? (c.sort ?? null) : typeof c === "string" || typeof c === "number" ? c : null);
const nodeOf = (c: Cell | ReactNode | undefined) => (isCell(c) ? c.node : c);

/**
 * Sortable table with numeric alignment and a sticky header. Rows come from the server with their
 * cells already rendered (links, badges), so the table needs no knowledge of the data.
 */
export function DataTable({
  columns,
  rows,
  caption,
  initialSort,
  empty,
  maxHeight,
  testId,
  pageSize,
}: {
  columns: Column[];
  rows: Row[];
  caption: string;
  initialSort?: { key: string; dir: "asc" | "desc" } | null;
  /** A sentence, a node, or an EmptyState (title, line, icon, action). */
  empty?: ReactNode | EmptyStateProps;
  /** Scroll inside the table past this height (the header stays put). */
  maxHeight?: number;
  testId?: string;
  /** Show this many rows at a time, with a pager below (sorting covers all rows). */
  pageSize?: number;
}) {
  const [sort, setSort] = useState(initialSort ?? null);
  const [page, setPage] = useState(1);
  const scroller = useScrollHint<HTMLDivElement>();
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = sortValue(a.cells[sort.key]);
      const y = sortValue(b.cells[sort.key]);
      if (x === y) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * dir;
    });
  }, [rows, sort]);

  if (!rows.length) {
    if (empty && typeof empty === "object" && !isValidElement(empty) && "title" in empty) return <EmptyState {...(empty as EmptyStateProps)} />;
    return <EmptyState title={(empty as ReactNode) ?? "Nothing to show for this range."} />;
  }
  const pages = pageSize ? Math.max(1, Math.ceil(sorted.length / pageSize)) : 1;
  const at = Math.min(page, pages);
  const shown = pageSize ? sorted.slice((at - 1) * pageSize, at * pageSize) : sorted;

  return (
    <>
    <div className="@container min-w-0">
    <div
      ref={scroller}
      // Without a height cap the header sticks to the window (no scroll container on wide screens). Columns
      // drop out with the box width (hideBelow), so a sideways scroll is the exception, and it is marked.
      className={cn("scroll-fade overscroll-x-contain", maxHeight ? "overflow-auto" : "overflow-x-clip")}
      style={maxHeight ? { maxHeight } : undefined}
      data-testid={testId}
    >
      <table className="w-full border-collapse text-[13px]">
        {/* Widths sit on the header cells, not on <col>: a hidden column must not keep its share of the width. */}
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c, i) => {
              const active = sort?.key === c.key;
              const canSort = c.sortable !== false;
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined}
                  // Fixed shares only once the box is wide enough to show every column; narrower, the browser sizes them.
                  style={c.width ? ({ "--col-w": c.width } as React.CSSProperties) : undefined}
                  className={cn(
                    "sticky top-0 z-10 border-b border-border bg-surface pt-1 pb-2 whitespace-nowrap text-muted label",
                    c.width && "@4xl:w-(--col-w)",
                    i === 0 ? "pr-3 pl-5 text-left @max-md:pl-3" : c.numeric || c.align === "right" ? "px-3 text-right" : "px-3 text-left",
                    i === columns.length - 1 && "pr-5 @max-md:pr-3",
                    hideCls(c),
                    c.className,
                  )}
                >
                  {canSort ? (
                    <button
                      type="button"
                      title={c.hint}
                      onClick={() => {
                        setSort({ key: c.key, dir: active && sort!.dir === "desc" ? "asc" : "desc" });
                        setPage(1);
                      }}
                      className={cn("group inline-flex items-center gap-1 rounded [text-transform:inherit] hover:text-fg", active && "text-fg", (c.numeric || c.align === "right") && "flex-row-reverse")}
                    >
                      {c.label}
                      {active ? (
                        sort!.dir === "asc" ? (
                          <ArrowUp className="size-3" aria-hidden />
                        ) : (
                          <ArrowDown className="size-3" aria-hidden />
                        )
                      ) : (
                        <ChevronsUpDown className="size-3 opacity-0 transition-opacity group-hover:opacity-60" aria-hidden />
                      )}
                    </button>
                  ) : (
                    <span title={c.hint}>{c.label}</span>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.id} className="rule-t transition-colors hover:bg-surface-2/70">
              {columns.map((c, i) => {
                const content = nodeOf(r.cells[c.key]);
                const cls = cn(
                  "py-2.5 align-middle",
                  i === 0 ? "pr-3 pl-5 text-left @max-md:pl-3" : "px-3",
                  i === columns.length - 1 && "pr-5 @max-md:pr-3",
                  c.numeric ? "text-right num text-[12.5px]" : c.align === "right" ? "text-right" : "text-left",
                  !c.wrap && "whitespace-nowrap",
                  hideCls(c),
                  c.className,
                );
                return i === 0 ? (
                  <th key={c.key} scope="row" className={cn(cls, "font-normal")}>
                    {content}
                  </th>
                ) : (
                  <td key={c.key} className={cls}>
                    {content}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </div>
    {pageSize ? <Pager page={at} pageSize={pageSize} total={sorted.length} onPage={setPage} /> : null}
    </>
  );
}
