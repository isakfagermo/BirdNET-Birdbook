import { ChevronRight, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { useStatsDiscoveries, useStatsSpecies, type StatsRange } from "@/api/queries";
import { ChartCard } from "@/components/charts/ChartCard";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { SpeciesImage } from "@/components/ui/SpeciesImage";
import { EmptyState } from "@/components/ui/States";
import { Tag } from "@/components/ui/Tag";
import { speciesName } from "@/lib/format";
import type { StatsFormat } from "./useStatsFormat";

interface CardProps {
  range: StatsRange;
  fmt: StatsFormat;
  className?: string;
}

function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-12 shrink-0" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-2 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------------------------- Most heard ---------------------------- */

export function RankingCard({ range, fmt, className }: CardProps) {
  const { t } = useTranslation("statistics");
  const q = useStatsSpecies(range, 20);
  const species = q.data?.species ?? [];
  const max = species.reduce((m, s) => Math.max(m, s.count), 0);

  return (
    <ChartCard
      title={t("rankingTitle")}
      status={q.status}
      error={q.error}
      onRetry={() => void q.refetch()}
      dimmed={q.isPlaceholderData}
      emptyText={q.status === "success" && species.length === 0 ? t("noActivity") : null}
      skeleton={<ListSkeleton />}
      className={className}
    >
      <ol className="-mx-2 space-y-1">
        {species.map((s, i) => {
          const name = speciesName(s.names, fmt.locale, s.scientificName);
          const pct = max > 0 ? Math.max(2, (s.count / max) * 100) : 0;
          return (
            <li key={s.id}>
              <Link
                to={`/birds/${encodeURIComponent(s.id)}`}
                className="flex min-h-16 items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-surface-2"
              >
                <span className="w-6 shrink-0 text-right text-base text-ink-muted tabular">
                  <span className="sr-only">{t("rank")} </span>
                  {i + 1}
                </span>
                <SpeciesImage src={s.imageUrl} alt="" className="size-12 shrink-0 rounded-xl" sizes="48px" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium text-ink">{name}</span>
                      {s.category === "other" && <Tag className="shrink-0">{t("otherSound")}</Tag>}
                    </span>
                    <span className="shrink-0 text-base text-ink tabular" aria-hidden>
                      {fmt.number(s.count)}
                    </span>
                    <span className="sr-only">{fmt.detections(s.count)}</span>
                  </span>
                  <span className="mt-1.5 block h-1.5 rounded-full bg-surface-2" aria-hidden>
                    <span className="block h-full rounded-full bg-sage" style={{ width: `${pct}%` }} />
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </ChartCard>
  );
}

/* ---------------------------- Discoveries ---------------------------- */

const INITIAL_DISCOVERIES = 8;

export function DiscoveriesCard({ range, fmt, className }: CardProps) {
  const { t } = useTranslation("statistics");
  const q = useStatsDiscoveries(range);
  const [expanded, setExpanded] = useState(false);
  const list = useMemo(
    () => [...(q.data?.species ?? [])].sort((a, b) => b.firstDetectedAt.localeCompare(a.firstDetectedAt)),
    [q.data],
  );
  const shown = expanded ? list : list.slice(0, INITIAL_DISCOVERIES);

  return (
    <ChartCard
      title={t("discoveriesTitle")}
      status={q.status}
      error={q.error}
      onRetry={() => void q.refetch()}
      dimmed={q.isPlaceholderData}
      skeleton={<ListSkeleton rows={3} />}
      className={className}
    >
      {list.length === 0 ? (
        <EmptyState icon={<Sparkles className="size-6" aria-hidden />} title={t("noDiscoveries")} />
      ) : (
        <>
          <ul className="-mx-2 space-y-1">
            {shown.map((s) => {
              const name = speciesName(s.names, fmt.locale, s.scientificName);
              return (
                <li key={s.id}>
                  <Link
                    to={`/birds/${encodeURIComponent(s.id)}`}
                    className="flex min-h-16 items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-surface-2"
                  >
                    <SpeciesImage src={s.imageUrl} alt="" className="size-12 shrink-0 rounded-xl" sizes="48px" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-ink">{name}</span>
                      <span className="block text-base text-ink-muted">
                        {t("firstHeard", { date: fmt.dayWithYear(s.firstDetectedAt.slice(0, 10)) })}
                        {s.count !== undefined && ` · ${fmt.detections(s.count)}`}
                      </span>
                    </span>
                    <ChevronRight className="size-5 shrink-0 text-ink-muted" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
          {list.length > INITIAL_DISCOVERIES && (
            <Button variant="ghost" size="sm" className="mt-2 -ml-2 min-h-11" aria-expanded={expanded} onClick={() => setExpanded((e) => !e)}>
              {expanded ? t("common:showLess") : t("common:showAll")}
            </Button>
          )}
        </>
      )}
    </ChartCard>
  );
}
