import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface DataColumn<T> {
  key: string;
  header: string;
  align?: "left" | "right";
  /** Render this column as the row header (th scope="row"). */
  rowHeader?: boolean;
  render: (row: T) => ReactNode;
}

/**
 * The exact-values twin of a chart. Long tables scroll inside a focusable,
 * labelled region so keyboard users can scroll them too.
 */
export function DataTable<T>({
  caption,
  columns,
  rows,
  getKey,
  className,
}: {
  caption: string;
  columns: DataColumn<T>[];
  rows: T[];
  getKey: (row: T) => string;
  className?: string;
}) {
  return (
    <div
      role="region"
      aria-label={caption}
      tabIndex={0}
      className={cn("max-h-80 overflow-auto rounded-xl border border-line", className)}
    >
      <table className="w-full border-collapse text-base">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-surface-2 text-ink">
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cn("px-3 py-2 font-medium", c.align === "right" ? "text-right" : "text-left")}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={getKey(row)} className="border-t border-line">
              {columns.map((c) => {
                const cls = cn("px-3 py-2 tabular", c.align === "right" ? "text-right" : "text-left", c.rowHeader && "font-normal");
                return c.rowHeader ? (
                  <th key={c.key} scope="row" className={cls}>
                    {c.render(row)}
                  </th>
                ) : (
                  <td key={c.key} className={cls}>
                    {c.render(row)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
