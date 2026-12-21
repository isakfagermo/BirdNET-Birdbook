import { ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { TodaySpecies } from "@companion/shared";
import { useLocale } from "@/hooks/useLocale";
import { formatTime, speciesName } from "@/lib/format";
import { SpeciesImage } from "@/components/ui/SpeciesImage";
import { Tag } from "@/components/ui/Tag";
import { useRealtimeStore } from "@/stores/realtime";
import { cn } from "@/lib/cn";

/** A species heard today, as a compact full-width row that opens the species page. */
export function BirdCard({ species: s, eager }: { species: TodaySpecies; eager?: boolean }) {
  const { t } = useTranslation(["common", "birds"]);
  const locale = useLocale();
  const fresh = useRealtimeStore((st) => st.freshSpecies.has(s.id));
  const name = speciesName(s.names, locale, s.scientificName);

  return (
    <li className={cn("relative", fresh && "animate-highlight rounded-2xl")}>
      <Link
        to={`/birds/${s.id}`}
        className="flex min-h-[72px] items-center gap-3 rounded-2xl py-2 pr-1 outline-none hover:bg-surface-2/60 focus-visible:outline-3 focus-visible:outline-[var(--focus)]"
      >
        <SpeciesImage src={s.imageUrl} alt="" eager={eager} className="size-14 shrink-0 rounded-xl" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-[1.0625rem] font-semibold">{name}</span>
            {s.category === "other" ? <Tag>{t("birds:otherSounds")}</Tag> : s.isNew ? <Tag tone="accent">{t("new")}</Tag> : null}
          </span>
          <span className="mt-0.5 block text-[0.9375rem] text-ink-muted tabular">{t("detections", { count: s.count })}</span>
        </span>
        {s.lastAt && (
          <time dateTime={s.lastAt} className="shrink-0 text-[0.9375rem] text-ink-muted tabular">
            {t("timeShort", { time: formatTime(s.lastAt, locale) })}
          </time>
        )}
        <ChevronRight className="size-5 shrink-0 text-ink-muted" aria-hidden />
      </Link>
    </li>
  );
}

export function BirdCardSkeleton() {
  return (
    <li aria-hidden className="flex min-h-[72px] items-center gap-3 py-2">
      <div className="skeleton size-14 shrink-0 rounded-xl" />
      <div className="flex-1 space-y-2">
        <div className="skeleton h-5 w-1/2 rounded-lg" />
        <div className="skeleton h-4 w-1/3 rounded-lg" />
      </div>
    </li>
  );
}
