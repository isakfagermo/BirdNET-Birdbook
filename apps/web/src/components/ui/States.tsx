import { CloudOff, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "@/api/client";
import { Button } from "./Button";
import { cn } from "@/lib/cn";

/**
 * Error state. Always states that this is a failure, never an absence of birds.
 */
export function ErrorState({ error, onRetry, className, compact }: { error: unknown; onRetry?: () => void; className?: string; compact?: boolean }) {
  const { t } = useTranslation("errors");
  const kind = error instanceof ApiError ? error.kind : "unknown";
  const message =
    kind === "network"
      ? t("network")
      : kind === "upstream"
        ? t("upstream")
        : kind === "notFound"
          ? t("notFound")
          : kind === "rateLimited"
            ? t("rateLimited")
            : kind === "disabled"
              ? t("disabled")
              : t("loadFailed");
  const showNotZero = kind === "network" || kind === "upstream" || kind === "unknown";
  return (
    <div role="alert" className={cn("rounded-2xl bg-surface-2 text-ink", compact ? "p-4" : "p-6", className)}>
      <div className="flex items-start gap-3">
        <CloudOff className="mt-0.5 size-6 shrink-0 text-ink-muted" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{message}</p>
          {showNotZero && <p className="mt-1 text-ink-muted">{t("notZero")}</p>}
          {onRetry && kind !== "notFound" && kind !== "disabled" && (
            <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
              <RefreshCw className="size-4" aria-hidden />
              {t("common:retry")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, body, className, children }: { icon?: ReactNode; title: string; body?: string; className?: string; children?: ReactNode }) {
  return (
    <div className={cn("rounded-2xl border border-dashed border-line p-6 text-center", className)}>
      {icon && <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-surface-2 text-ink-muted">{icon}</div>}
      <p className="font-medium">{title}</p>
      {body && <p className="mx-auto mt-1 max-w-md text-ink-muted">{body}</p>}
      {children}
    </div>
  );
}
