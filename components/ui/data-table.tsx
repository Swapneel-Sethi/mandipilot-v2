import type { ReactNode } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";

export type DataTableColumn<T> = {
  id: string;
  header: string;
  align?: "left" | "right";
  rowHeader?: boolean;
  render: (row: T) => ReactNode;
  className?: string;
  headerClassName?: string;
};

type DataTableProps<T> = {
  columns: readonly DataTableColumn<T>[];
  rows: readonly T[];
  getRowKey: (row: T) => string;
  caption: string;
  emptyTitle: string;
  emptyDescription: string;
  emptyAction?: ReactNode;
  loading?: boolean;
  loadingRows?: number;
  stickyFirstColumn?: boolean;
  minWidthClassName?: string;
  className?: string;
};

export function DataTable<T>({
  columns,
  rows,
  getRowKey,
  caption,
  emptyTitle,
  emptyDescription,
  emptyAction,
  loading = false,
  loadingRows = 5,
  stickyFirstColumn = false,
  minWidthClassName = "min-w-[880px]",
  className,
}: DataTableProps<T>) {
  if (!loading && rows.length === 0) {
    return (
      <div className={cn("w-full", className)}>
        <EmptyState
          className="px-5"
          title={emptyTitle}
          description={emptyDescription}
          action={emptyAction}
        />
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label={`${caption}. Scroll horizontally if needed.`}
      aria-busy={loading || undefined}
      tabIndex={0}
      className={cn("w-full overflow-x-auto", className)}
    >
      <table
        className={cn(
          "w-full border-collapse text-left text-[13px] leading-[18px]",
          minWidthClassName,
        )}
      >
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border bg-subtle-surface">
            {columns.map((column, index) => (
              <th
                key={column.id}
                scope="col"
                className={cn(
                  "type-table-header whitespace-nowrap px-3 py-2.5 text-muted",
                  column.align === "right" ? "text-right" : "text-left",
                  stickyFirstColumn &&
                    index === 0 &&
                    "sticky left-0 z-20 border-r border-border bg-subtle-surface",
                  column.headerClassName,
                )}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading ? (
            Array.from({ length: loadingRows }).map((_, rowIndex) => (
              <tr key={rowIndex} className="border-b border-border">
                {columns.map((column, columnIndex) => (
                  <td
                    key={column.id}
                    className={cn(
                      "px-3 py-2.5",
                      stickyFirstColumn &&
                        columnIndex === 0 &&
                        "sticky left-0 z-10 border-r border-border bg-surface",
                    )}
                  >
                    <Skeleton
                      className={cn(
                        "h-3",
                        column.align === "right" ? "ml-auto w-16" : "w-24",
                      )}
                    />
                  </td>
                ))}
              </tr>
            ))
          ) : (
            rows.map((row) => (
              <tr
                key={getRowKey(row)}
                className="group border-b border-border transition-colors duration-150 last:border-b-0 hover:bg-subtle-surface"
              >
                {columns.map((column, index) => {
                  const cellClassName = cn(
                    "whitespace-nowrap px-3 py-2.5 text-ink-soft",
                    column.align === "right" && "text-right tnum",
                    stickyFirstColumn &&
                      index === 0 &&
                      "sticky left-0 z-10 border-r border-border bg-surface group-hover:bg-subtle-surface",
                    column.className,
                  );

                  if (column.rowHeader) {
                    return (
                      <th
                        key={column.id}
                        scope="row"
                        className={cn(cellClassName, "font-normal text-ink")}
                      >
                        {column.render(row)}
                      </th>
                    );
                  }

                  return (
                    <td key={column.id} className={cellClassName}>
                      {column.render(row)}
                    </td>
                  );
                })}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
