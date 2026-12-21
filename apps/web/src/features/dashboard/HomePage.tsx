import { Bird, ChevronDown, ChevronRight, Languages, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useConfig } from "@/app/config";
import { useSpeciesListQuery, useTodayQuery } from "@/api/queries";
import { useLocale } from "@/hooks/useLocale";
import { useNow } from "@/hooks/useNow";
import { formatLongDate, formatNumber, formatPercent, formatRelative, formatTime, speciesName } from "@/lib/format";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { ErrorState, EmptyState } from "@/components/ui/States";
import { PlayButton } from "@/components/ui/PlayButton";
import { SpeciesImage } from "@/components/ui/SpeciesImage";
import { Skeleton } from "@/components/ui/Skeleton";
import { DetectionRow } from "@/components/birds/DetectionRow";
import { LiveListenCard } from "@/features/live/LiveListenCard";
import { BirdCard, BirdCardSkeleton } from "./BirdCard";
import { HearingNow } from "./HearingNow";
import { LanguageSwitch } from "@/components/layout/LanguageSwitch";

const PREVIEW_COUNT = 6;

export function HomePage() {
  const { t } = useTranslation(["dashboard", "common"]);
  const cfg = useConfig();
  const locale = useLocale();
  const now = useNow(30_000);
  const today = useTodayQuery();
  const [expanded, setExpanded] = useState(false);

  // Most recently heard first. Ordering options live on the Fugler page.
  const species = useMemo(
    () => [...(today.data?.species ?? [])].sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? "")),
    [today.data?.species],
  );

  const visible = expanded ? species : species.slice(0, PREVIEW_COUNT);
  const latest = today.data?.latest ?? null;

  return (
    <div className="animate-fade-in">
      <header className="pt-2 pb-6 lg:pt-0">
        <h1 className="text-[2.25rem] leading-[1.1] font-semibold text-primary-fg sm:text-[2.75rem]">{cfg.appName}</h1>
        <p className="mt-2 text-lg text-ink-muted">{formatLongDate(new Date(now), locale)}</p>
      </header>

      {/* 0. Is a bird singing right now? Only shown while BirdNET-Go is hearing one. */}
      <HearingNow />

      {/* 1. What birds have been detected today? */}
      <section aria-labelledby="today-heading">
        <SectionHeader
          id="today-heading"
          title={t("todayTitle")}
          subtitle={
            today.data
              ? t("todaySummary", {
                  species: t("common:species", { count: today.data.speciesCount }),
                  detections: t("common:detections", { count: today.data.totalDetections }),
                })
              : undefined
          }
          action={{ to: `/recordings?date=${today.data?.date ?? ""}`, label: t("common:seeAll") }}
          className="mb-3"
        />

        {today.isPending ? (
          <ul className="grid divide-y divide-line lg:grid-cols-2 lg:gap-x-8 lg:divide-y-0" aria-busy="true">
            {Array.from({ length: 4 }, (_, i) => (
              <BirdCardSkeleton key={i} />
            ))}
          </ul>
        ) : today.isError && !today.data ? (
          <ErrorState error={today.error} onRetry={() => void today.refetch()} />
        ) : species.length === 0 ? (
          <EmptyState icon={<Bird className="size-6" aria-hidden />} title={t("noBirdsYet")} body={t("noBirdsYetBody")} />
        ) : (
          <>
            <ul className="grid divide-y divide-line lg:grid-cols-2 lg:gap-x-8 lg:divide-y-0">
              {visible.map((s, i) => (
                <BirdCard key={s.id} species={s} eager={i < PREVIEW_COUNT} />
              ))}
            </ul>
            {species.length > PREVIEW_COUNT && (
              <button
                type="button"
                onClick={() => setExpanded((e) => !e)}
                aria-expanded={expanded}
                className="mt-3 flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-surface-2 font-medium text-ink transition-colors hover:bg-surface-3"
              >
                {expanded ? t("common:showLess") : t("showAllBirds", { count: species.length })}
                <ChevronDown className={`size-5 transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden />
              </button>
            )}
          </>
        )}
      </section>

      <hr className="my-8 border-line" />

      {/* 2. What bird was detected most recently? */}
      <section aria-labelledby="latest-heading">
        <h2 id="latest-heading" className="mb-4 text-[1.625rem] leading-tight font-semibold">
          {t("latestTitle")}
        </h2>
        {today.isPending ? (
          <div className="flex items-center gap-4">
            <Skeleton className="size-28 rounded-2xl" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-7 w-1/2" />
              <Skeleton className="h-5 w-2/3" />
            </div>
          </div>
        ) : latest ? (
          <LatestDetection now={now} />
        ) : today.isError ? (
          <ErrorState error={today.error} compact />
        ) : (
          <p className="text-ink-muted">{t("latestNone")}</p>
        )}
      </section>

      {/* 3. Can I listen to the garden right now? */}
      {cfg.features.liveAudio && (
        <section className="mt-8" aria-label={t("listenTitle")}>
          <LiveListenCard />
        </section>
      )}

      {/* 4. What else is interesting today? */}
      {today.data && today.data.species.length > 0 && <SecondaryContent now={now} />}

      {/* Language: at the bottom of Home on phones (in the sidebar on desktop). */}
      <footer className="mt-12 flex items-center justify-center gap-2 border-t border-line pt-4 text-ink-muted lg:hidden">
        <Languages className="size-5" aria-hidden />
        <LanguageSwitch />
      </footer>
    </div>
  );
}

function LatestDetection({ now }: { now: number }) {
  const { t } = useTranslation(["dashboard", "common"]);
  const cfg = useConfig();
  const locale = useLocale();
  const d = useTodayQuery().data?.latest;
  if (!d) return null;
  const name = speciesName(d.names, locale, d.scientificName);
  const canPlay = cfg.features.recordings && d.recordingStatus === "available";
  return (
    <div className="relative flex items-center gap-4">
      <Link to={`/recordings/${d.id}`} className="shrink-0 rounded-2xl" aria-label={`${name}, ${t("common:details")}`}>
        <SpeciesImage src={`/api/v1/species/${d.speciesId}/image`} alt="" className="size-24 rounded-2xl sm:size-28" eager />
      </Link>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[1.75rem] leading-tight font-semibold">
          <Link to={`/birds/${d.speciesId}`} className="hover:underline">
            {name}
          </Link>
        </p>
        <p className="mt-1 text-ink-muted">
          <time dateTime={d.timestamp} title={formatTime(d.timestamp, locale)}>
            {t("common:heardAgo", { ago: formatRelative(d.timestamp, locale, now) })}
          </time>
        </p>
        <p className="text-ink-muted" title={t("common:confidenceHelp")}>
          {t("common:confidence", { value: formatPercent(d.confidence, locale) })}
        </p>
      </div>
      {canPlay ? (
        <PlayButton
          size="lg"
          track={{ detectionId: d.id, speciesId: d.speciesId, title: name, subtitle: formatTime(d.timestamp, locale), imageUrl: `/api/v1/species/${d.speciesId}/image` }}
        />
      ) : d.recordingStatus === "pending" ? (
        <span className="text-sm text-ink-muted">{t("common:recordingPending")}</span>
      ) : null}
    </div>
  );
}

function SecondaryContent({ now }: { now: number }) {
  const { t } = useTranslation(["dashboard", "common"]);
  const locale = useLocale();
  const data = useTodayQuery().data!;
  const speciesList = useSpeciesListQuery("bird");

  const mostActive = [...data.species].sort((a, b) => b.count - a.count).slice(0, 3);
  const maxCount = mostActive[0]?.count ?? 1;
  const newThisWeek = (speciesList.data ?? []).filter((s) => s.isNew).slice(0, 6);

  return (
    <div className="mt-10 grid gap-10 lg:grid-cols-2 lg:gap-x-10">
      {newThisWeek.length > 0 && (
        <section aria-labelledby="new-heading" className="lg:col-span-2">
          <h2 id="new-heading" className="mb-4 flex items-center gap-2 text-xl font-semibold">
            <Sparkles className="size-5 text-accent-fg" aria-hidden />
            {t("discoveriesTitle")}
          </h2>
          <ul className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2">
            {newThisWeek.map((s) => (
              <li key={s.id} className="w-36 shrink-0 snap-start">
                <Link to={`/birds/${s.id}`} className="block rounded-2xl">
                  <SpeciesImage src={s.imageUrl} alt="" className="aspect-square w-full rounded-2xl" />
                  <span className="mt-2 block truncate font-medium">{speciesName(s.names, locale, s.scientificName)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="active-heading">
        <h2 id="active-heading" className="mb-4 text-xl font-semibold">
          {t("mostActiveTitle")}
        </h2>
        <ol className="space-y-3">
          {mostActive.map((s) => {
            const name = speciesName(s.names, locale, s.scientificName);
            return (
              <li key={s.id}>
                <Link to={`/birds/${s.id}`} className="group flex items-center gap-3 rounded-xl">
                  <SpeciesImage src={s.imageUrl} alt="" className="size-12 shrink-0 rounded-xl" />
                  <span className="min-w-0 flex-1">
                    <span className="flex justify-between gap-2">
                      <span className="truncate font-medium group-hover:underline">{name}</span>
                      <span className="shrink-0 text-ink-muted tabular">{formatNumber(s.count, locale)}</span>
                    </span>
                    <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                      <span className="block h-full rounded-full bg-sage" style={{ width: `${Math.max(6, (s.count / maxCount) * 100)}%` }} />
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
        <p className="mt-5 text-ink-muted">{t("todayCount", { count: data.speciesCount })}</p>
      </section>

      <section aria-labelledby="recent-heading">
        <SectionHeader
          id="recent-heading"
          as="h2"
          title={<span className="text-xl">{t("recentTitle")}</span>}
          action={{ to: "/recordings", label: t("fullHistory") }}
          className="mb-2"
        />
        <ul className="divide-y divide-line">
          {data.recent.slice(0, 5).map((d) => (
            <DetectionRow key={d.id} detection={d} now={now} />
          ))}
        </ul>
        <Link
          to="/birds"
          className="mt-4 flex min-h-12 items-center justify-between gap-3 rounded-xl py-2 bg-surface-2 px-4 font-medium hover:bg-surface-3"
        >
          <span className="min-w-0">{t("collectionTitle")}</span>
          <span className="flex shrink-0 items-center gap-1 text-ink-muted">
            {speciesList.data && <span className="text-[0.9375rem] font-normal">{t("collectionCount", { count: speciesList.data.length })}</span>}
            <ChevronRight className="size-5" aria-hidden />
          </span>
        </Link>
      </section>
    </div>
  );
}
