import { Table2 } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState, ErrorState } from "@/components/ui/States";
import { cn } from "@/lib/cn";

export type CardStatus = "pending" | "error" | "success";

/**
 * Card frame shared by every statistics chart: heading, loading skeleton,
 * error with retry (a failure is never drawn as zero activity), empty state,
 * and a "Show as table" toggle revealing the exact values.
 */
export function ChartCard({
  title,
  subtitle,
  status,
  error,
  onRetry,
  dimmed,
  emptyText,
  skeleton,
  table,
  footer,
  children,
  className,
}: {
  title: string;
  subtitle?: ReactNode;
  status: CardStatus;
  error?: unknown;
  onRetry?: () => void;
  /** Previous period's data shown while the new period loads. */
  dimmed?: boolean;
  /** When set, the card shows an empty state instead of the chart. */
  emptyText?: string | null;
  skeleton?: ReactNode;
  table?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const { t } = useTranslation("statistics");
  const headingId = useId();
  const tableId = useId();
  const [showTable, setShowTable] = useState(false);
  const ready = status === "success" && !emptyText;

  return (
    <section aria-labelledby={headingId} className={cn("rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-6", className)}>
      <div className="mb-4">
        <h2 id={headingId} className="text-xl font-semibold text-ink">
          {title}
        </h2>
        {subtitle && <p className="mt-1 text-base text-ink-muted">{subtitle}</p>}
      </div>

      {status === "pending" && (skeleton ?? <Skeleton className="h-56 w-full" />)}
      {status === "error" && <ErrorState error={error} onRetry={onRetry} compact />}
      {status === "success" && emptyText && <EmptyState title={emptyText} />}

      {ready && (
        <>
          <div className={cn("transition-opacity duration-200", dimmed && "opacity-50")} aria-busy={dimmed || undefined}>
            {children}
          </div>
          {footer}
          {table && (
            <div className="mt-3">
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2 min-h-11"
                aria-expanded={showTable}
                aria-controls={tableId}
                onClick={() => setShowTable((s) => !s)}
              >
                <Table2 className="size-4" aria-hidden />
                {showTable ? t("hideTable") : t("showTable")}
              </Button>
              <div id={tableId} hidden={!showTable} className="mt-2">
                {showTable && table}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
