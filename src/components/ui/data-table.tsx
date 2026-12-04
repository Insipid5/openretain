"use client";

import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { isValidElement, useMemo, useState, type ReactNode } from "react";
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
    <div
      // Without a height cap the header sticks to the window (no scroll container on wide screens); phones scroll sideways.
      className={cn("overscroll-x-contain", maxHeight ? "overflow-auto" : "max-xl:overflow-x-auto")}
      style={maxHeight ? { maxHeight } : undefined}
      data-testid={testId}
    >
      <table className="w-full border-collapse text-[13px]">
        {columns.some((c) => c.width) ? (
          <colgroup>
            {columns.map((c) => (
              <col key={c.key} style={c.width ? { width: c.width } : undefined} className={c.hideOnMobile ? "max-sm:hidden" : undefined} />
            ))}
          </colgroup>
        ) : null}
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
                  className={cn(
                    "sticky top-0 z-10 border-b border-border bg-surface pt-1 pb-2 whitespace-nowrap text-muted label",
                    i === 0 ? "pr-3 pl-5 text-left" : c.numeric || c.align === "right" ? "px-3 text-right" : "px-3 text-left",
                    i === columns.length - 1 && "pr-5",
                    c.hideOnMobile && "max-sm:hidden",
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
                  i === 0 ? "pr-3 pl-5 text-left" : "px-3",
                  i === columns.length - 1 && "pr-5",
                  c.numeric ? "text-right num text-[12.5px]" : c.align === "right" ? "text-right" : "text-left",
                  !c.wrap && "whitespace-nowrap",
                  c.hideOnMobile && "max-sm:hidden",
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
    {pageSize ? <Pager page={at} pageSize={pageSize} total={sorted.length} onPage={setPage} /> : null}
    </>
  );
}
