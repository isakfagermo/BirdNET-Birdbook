import { BarChart3 } from "lucide-react";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { useStatsSummary, type StatsRange } from "@/api/queries";
import { useConfig } from "@/app/config";
import { EmptyState } from "@/components/ui/States";
import { stationDateKey } from "@/lib/format";
import { DailyCard, HeatmapCard, HourlyCard, MonthlyCard } from "./ChartCards";
import { ExportButton } from "./ExportButton";
import { KpiSummary } from "./KpiSummary";
import { daySpan, paramsFromRange, rangeFromParams } from "./period";
import { PeriodSelector } from "./PeriodSelector";
import { DiscoveriesCard, RankingCard } from "./SpeciesCards";
import { useStatsFormat } from "./useStatsFormat";

/** Approximate length of a period in days, known before the server resolves it (avoids layout jumps). */
function estimateSpan(r: StatsRange, today: string): number {
  switch (r.period) {
    case "today":
    case "yesterday":
      return 1;
    case "7d":
      return 7;
    case "30d":
      return 30;
    case "month":
      return daySpan(`${today.slice(0, 7)}-01`, today);
    case "year":
      return daySpan(`${today.slice(0, 4)}-01-01`, today);
    case "all":
      return Number.POSITIVE_INFINITY;
    case "custom":
      return r.from && r.to ? daySpan(r.from, r.to) : 7;
  }
}

export default function StatisticsPage() {
  const { t } = useTranslation("statistics");
  const cfg = useConfig();
  const fmt = useStatsFormat();
  const [params, setParams] = useSearchParams();
  const today = stationDateKey();
  const range = useMemo(() => rangeFromParams(params, today), [params, today]);
  const setRange = useCallback((r: StatsRange) => setParams(paramsFromRange(r)), [setParams]);

  const summary = useStatsSummary(range);
  const resolved = summary.data && !summary.isPlaceholderData ? { from: summary.data.from, to: summary.data.to } : undefined;

  const span = resolved ? daySpan(resolved.from, resolved.to) : estimateSpan(range, today);
  const showDaily = span > 1;
  const showHeatmap = span >= 7;
  const showMonthly = range.period === "year" || range.period === "all" || span >= 60;
  const isEmpty = summary.isSuccess && !summary.isPlaceholderData && summary.data.totalDetections === 0;

  const kpiTitle = range.period === "custom" ? t("customHeading") : t(`period.${range.period}`);

  if (!cfg.features.statistics) {
    return (
      <div className="pt-4 lg:pt-0">
        <h1 className="mb-6 text-[2rem] leading-tight font-semibold text-ink">{t("title")}</h1>
        <EmptyState icon={<BarChart3 className="size-6" aria-hidden />} title={t("errors:disabled")} />
      </div>
    );
  }

  return (
    <div className="animate-fade-in space-y-5 pt-4 lg:pt-0">
      <h1 className="text-[2rem] leading-tight font-semibold text-ink">{t("title")}</h1>

      <PeriodSelector range={range} today={today} rangeText={resolved ? fmt.range(resolved.from, resolved.to) : undefined} onChange={setRange} />

      <KpiSummary title={kpiTitle} query={summary} fmt={fmt} />

      {isEmpty ? (
        <EmptyState icon={<BarChart3 className="size-6" aria-hidden />} title={t("noActivity")} body={t("noActivityBody")} />
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-2">
          {showDaily && <DailyCard range={range} fmt={fmt} className="lg:col-span-2" />}
          <HourlyCard range={range} fmt={fmt} className={showHeatmap ? undefined : "lg:col-span-2"} />
          {showHeatmap && <HeatmapCard range={range} fmt={fmt} resolved={resolved} />}
          {showMonthly && <MonthlyCard range={range} fmt={fmt} className="lg:col-span-2" />}
          <RankingCard range={range} fmt={fmt} />
          <DiscoveriesCard range={range} fmt={fmt} />
        </div>
      )}

      <ExportButton range={range} fmt={fmt} />
    </div>
  );
}
