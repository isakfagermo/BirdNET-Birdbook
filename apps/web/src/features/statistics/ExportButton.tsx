import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useStatsDaily, useStatsSpecies, type StatsRange } from "@/api/queries";
import { Button } from "@/components/ui/Button";
import { speciesName } from "@/lib/format";
import { buildStatisticsCsv, csvDelimiterFor, csvFileName, downloadCsv } from "./csv";
import type { StatsFormat } from "./useStatsFormat";

/**
 * FR-24: client-side CSV of the loaded daily counts and species ranking for
 * the selected period. Shares cached queries with the charts (no extra requests).
 */
export function ExportButton({ range, fmt }: { range: StatsRange; fmt: StatsFormat }) {
  const { t } = useTranslation("statistics");
  const daily = useStatsDaily(range);
  const species = useStatsSpecies(range, 20);
  const ready = daily.isSuccess && species.isSuccess && !daily.isPlaceholderData && !species.isPlaceholderData;

  const onExport = () => {
    if (!daily.data || !species.data) return;
    const delimiter = csvDelimiterFor(fmt.locale);
    const csv = buildStatisticsCsv(
      {
        from: daily.data.from,
        to: daily.data.to,
        daily: daily.data.days,
        species: species.data.species.map((s) => ({
          name: speciesName(s.names, fmt.locale, s.scientificName),
          scientificName: s.scientificName,
          category: s.category,
          count: s.count,
        })),
        labels: {
          period: t("period.label"),
          date: t("dateCol"),
          detections: t("count"),
          noData: t("noData"),
          rank: t("rank"),
          species: t("speciesCol"),
          scientificName: t("common:scientificName"),
          category: t("categoryCol"),
          categories: { bird: t("categoryBird"), other: t("otherSound") },
        },
      },
      delimiter,
    );
    downloadCsv(csv, csvFileName(daily.data.from, daily.data.to));
  };

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-ink-muted">{t("exportHelp")}</p>
      <Button variant="secondary" onClick={onExport} disabled={!ready} className="shrink-0">
        <Download className="size-5" aria-hidden />
        {t("export")}
      </Button>
    </div>
  );
}
