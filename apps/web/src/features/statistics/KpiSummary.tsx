import { useTranslation } from "react-i18next";
import type { StatsSummary } from "@companion/shared";
import { Skeleton } from "@/components/ui/Skeleton";
import { ErrorState } from "@/components/ui/States";
import { cn } from "@/lib/cn";
import { formatPercent } from "@/lib/format";
import { relativeChange } from "./period";
import type { StatsFormat } from "./useStatsFormat";

type Tone = "up" | "down" | "neutral";

function Kpi({ label, value, change, tone }: { label: string; value: string; change?: string | null; tone?: Tone }) {
  return (
    <div className="min-w-0">
      <p className="text-base text-ink-muted">{label}</p>
      {/* Proportional figures for large standalone numbers. */}
      <p className="mt-1 text-[2.5rem] leading-none font-semibold tracking-tight text-ink sm:text-5xl">{value}</p>
      {change && (
        <p className={cn("mt-2 text-base", tone === "up" ? "font-medium text-success-fg" : "text-ink-muted")}>{change}</p>
      )}
    </div>
  );
}

/**
 * Headline numbers for the period with a comparison to the previous
 * equivalent period. Decreases are shown calmly (muted), not as alarms.
 */
export function KpiSummary({
  title,
  query,
  fmt,
}: {
  title: string;
  query: { data?: StatsSummary; status: "pending" | "error" | "success"; error: unknown; refetch: () => unknown; isPlaceholderData: boolean };
  fmt: StatsFormat;
}) {
  const { t } = useTranslation("statistics");
  const s = query.data;

  let detectionChange: string | null = null;
  let detectionTone: Tone = "neutral";
  let speciesChange: string | null = null;
  let speciesTone: Tone = "neutral";

  if (s?.previous) {
    const rel = relativeChange(s.totalDetections, s.previous.totalDetections);
    if (rel === null) {
      detectionChange = s.totalDetections > 0 ? t("changeNoPrevious") : t("changeSame");
    } else if (Math.round(rel * 100) === 0) {
      detectionChange = t("changeSame");
    } else if (rel > 0) {
      detectionChange = t("changeUp", { value: formatPercent(rel, fmt.locale) });
      detectionTone = "up";
    } else {
      detectionChange = t("changeDown", { value: formatPercent(-rel, fmt.locale) });
      detectionTone = "down";
    }

    const diff = s.uniqueSpecies - s.previous.uniqueSpecies;
    if (diff > 0) {
      speciesChange = t("speciesMore", { count: diff });
      speciesTone = "up";
    } else if (diff < 0) {
      speciesChange = t("speciesFewer", { count: -diff });
      speciesTone = "down";
    } else {
      speciesChange = t("changeSame");
    }
  }

  return (
    <section aria-labelledby="stats-kpi-heading" className="rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-6">
      <h2 id="stats-kpi-heading" className="text-xl font-semibold text-ink">
        {title}
      </h2>

      {query.status === "pending" && (
        <div className="mt-4 grid grid-cols-2 gap-6" aria-hidden>
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      )}
      {query.status === "error" && <ErrorState className="mt-4" error={query.error} onRetry={() => void query.refetch()} compact />}

      {query.status === "success" && s && (
        <div className={cn("transition-opacity duration-200", query.isPlaceholderData && "opacity-50")} aria-busy={query.isPlaceholderData || undefined}>
          <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-6">
            <Kpi label={t("detections")} value={fmt.number(s.totalDetections)} change={detectionChange} tone={detectionTone} />
            <Kpi label={t("uniqueSpecies")} value={fmt.number(s.uniqueSpecies)} change={speciesChange} tone={speciesTone} />
          </div>
          <div className="mt-5 flex items-baseline justify-between gap-4 border-t border-line pt-4">
            <p className="text-base text-ink-muted">{t("lifetimeSpecies")}</p>
            <p className="text-xl font-semibold text-ink tabular">{fmt.number(s.lifetimeSpecies)}</p>
          </div>
        </div>
      )}

      <p className="mt-4 text-sm text-ink-muted">{t("countNote")}</p>
    </section>
  );
}
