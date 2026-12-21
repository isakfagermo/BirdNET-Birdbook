import { ArrowLeft, ChevronRight, ExternalLink, Info } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { useConfig } from "@/app/config";
import { useDetectionsInfinite, useSpeciesQuery } from "@/api/queries";
import { useLocale } from "@/hooks/useLocale";
import { useNow } from "@/hooks/useNow";
import { INTL_LOCALE } from "@/lib/i18n";
import { formatDate, formatNumber, formatRelative, formatTime, hourLabel, speciesName, stationDateKey } from "@/lib/format";
import { SpeciesImage } from "@/components/ui/SpeciesImage";
import { ErrorState } from "@/components/ui/States";
import { Skeleton } from "@/components/ui/Skeleton";
import { Sheet } from "@/components/ui/Sheet";
import { Tag } from "@/components/ui/Tag";
import { IconButton } from "@/components/ui/Button";
import { DetectionRow } from "@/components/birds/DetectionRow";
import { MiniBars } from "./MiniBars";
import { safeExternalUrl } from "@/lib/url";

export default function SpeciesPage() {
  const { id = "" } = useParams();
  const { t } = useTranslation(["birds", "common"]);
  const locale = useLocale();
  const navigate = useNavigate();
  const now = useNow(60_000);
  const q = useSpeciesQuery(id);
  const [creditOpen, setCreditOpen] = useState(false);

  const back = (
    <button
      type="button"
      onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/birds"))}
      className="-ml-3 mb-2 inline-flex min-h-12 items-center gap-1 rounded-xl px-3 font-medium text-primary-fg hover:bg-surface-2"
    >
      <ArrowLeft className="size-5" aria-hidden />
      {t("common:back")}
    </button>
  );

  if (q.isPending) {
    return (
      <div aria-busy="true">
        {back}
        <Skeleton className="aspect-[4/3] w-full rounded-3xl sm:aspect-[16/9]" />
        <Skeleton className="mt-5 h-10 w-1/2" />
        <Skeleton className="mt-2 h-5 w-1/3" />
      </div>
    );
  }
  if (q.isError || !q.data) {
    return (
      <div>
        {back}
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </div>
    );
  }

  const s = q.data;
  const name = speciesName(s.names, locale, s.scientificName);
  const otherLocale = locale === "nb" ? "en" : "nb";
  const description = s.descriptions[locale] ?? s.descriptions[otherLocale];
  const descriptionLang = s.descriptions[locale] ? locale : otherLocale;
  const months = Array.from({ length: 12 }, (_, i) =>
    new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: "narrow", timeZone: "UTC" }).format(new Date(Date.UTC(2024, i, 15))),
  );
  const currentMonth = Number(stationDateKey().slice(5, 7)) - 1;

  return (
    <article className="animate-fade-in">
      {back}
      <div className="relative">
        <SpeciesImage src={s.imageUrl} alt={name} eager className="aspect-[4/3] w-full rounded-3xl sm:aspect-[16/9]" />
        {s.image && (s.image.author || s.image.license) && (
          <IconButton
            label={t("common:photo.creditTitle")}
            onClick={() => setCreditOpen(true)}
            className="absolute right-2 bottom-2 bg-black/45 text-white hover:bg-black/60"
          >
            <Info className="size-5" aria-hidden />
          </IconButton>
        )}
      </div>

      <header className="mt-5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[2.25rem] leading-tight font-semibold">{name}</h1>
          {s.isNew && <Tag tone="accent">{t("common:newSpecies")}</Tag>}
        </div>
        <p className="mt-1 text-lg text-ink-muted italic" lang="la">
          {s.scientificName}
        </p>
        {(s.familyCommon || s.family) && (
          <p className="mt-1 text-ink-muted">
            {t("family")}: {s.family}
            {s.familyCommon && s.familyCommon !== s.family ? ` (${s.familyCommon})` : ""}
          </p>
        )}
      </header>

      {description && (
        <section className="mt-5" aria-label={t("about")}>
          <p className="max-w-prose text-[1.0625rem] leading-relaxed" lang={descriptionLang}>
            {description.text}
          </p>
          <a
            href={safeExternalUrl(description.url)}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="mt-2 inline-flex min-h-11 items-center gap-1 text-[0.9375rem] text-ink-muted underline-offset-4 hover:underline"
          >
            {t("descriptionSource", { source: description.source })}
            <ExternalLink className="size-4" aria-hidden />
          </a>
        </section>
      )}

      <dl className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("totalDetections")} value={formatNumber(s.totalDetections, locale)} />
        <Stat label={t("detectionsToday")} value={formatNumber(s.detectionsToday, locale)} />
        <Stat label={t("firstHeard")} value={s.firstDetectedAt ? formatDate(s.firstDetectedAt, locale) : "–"} />
        <Stat
          label={t("lastHeard")}
          value={
            s.lastDetectedAt
              ? stationDateKey(new Date(s.lastDetectedAt)) === stationDateKey(new Date(now))
                ? `${t("common:today")}, ${formatTime(s.lastDetectedAt, locale)}`
                : formatRelative(s.lastDetectedAt, locale, now)
              : "–"
          }
        />
      </dl>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        {s.monthly && (
          <MiniBars
            title={t("activityYear")}
            description={t("monthsChartLabel", { year: s.monthlyYear })}
            labels={months}
            values={s.monthly}
            locale={locale}
            highlightIndex={currentMonth}
          />
        )}
        {s.hourly && (
          <MiniBars
            title={t("activityDay")}
            description={t("hoursChartLabel")}
            labels={Array.from({ length: 24 }, (_, h) => hourLabel(h))}
            values={s.hourly}
            locale={locale}
            tickEvery={6}
          />
        )}
      </div>

      <SpeciesRecordings speciesId={s.id} />

      <Sheet open={creditOpen} onOpenChange={setCreditOpen} title={t("common:photo.creditTitle")}>
        <dl className="space-y-3">
          {s.image?.author && (
            <div>
              <dt className="text-ink-muted">{t("common:photo.credit")}</dt>
              <dd className="font-medium">
                {safeExternalUrl(s.image.authorUrl) ? (
                  <a href={safeExternalUrl(s.image.authorUrl)} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-4">
                    {s.image.author}
                  </a>
                ) : (
                  s.image.author
                )}
              </dd>
            </div>
          )}
          {s.image?.license && (
            <div>
              <dt className="text-ink-muted">{t("common:photo.license")}</dt>
              <dd className="font-medium">
                {safeExternalUrl(s.image.licenseUrl) ? (
                  <a href={safeExternalUrl(s.image.licenseUrl)} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-4">
                    {s.image.license}
                  </a>
                ) : (
                  s.image.license
                )}
              </dd>
            </div>
          )}
          {s.image?.provider && (
            <div>
              <dt className="text-ink-muted">{t("common:photo.source")}</dt>
              <dd className="font-medium capitalize">{s.image.provider}</dd>
            </div>
          )}
        </dl>
      </Sheet>
    </article>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-surface p-4 shadow-card">
      <dt className="text-[0.9375rem] text-ink-muted">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular">{value}</dd>
    </div>
  );
}

function SpeciesRecordings({ speciesId }: { speciesId: string }) {
  const { t } = useTranslation(["birds", "common"]);
  const cfg = useConfig();
  const q = useDetectionsInfinite({ species: [speciesId], pageSize: 8, sort: "newest" });
  const items = q.data?.pages[0]?.items ?? [];
  return (
    <section className="mt-8" aria-labelledby="rec-heading">
      <h2 id="rec-heading" className="mb-2 text-xl font-semibold">
        {cfg.features.recordings ? t("recordings") : t("common:details")}
      </h2>
      {q.isPending ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} compact />
      ) : items.length === 0 ? (
        <p className="text-ink-muted">{t("noRecordings")}</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((d) => (
            <DetectionRow key={d.id} detection={d} timeStyle="datetime" />
          ))}
        </ul>
      )}
      <Link
        to={`/recordings?species=${speciesId}`}
        className="mt-3 flex min-h-12 items-center justify-between rounded-xl bg-surface-2 px-4 font-medium hover:bg-surface-3"
      >
        {t("allRecordings")}
        <ChevronRight className="size-5" aria-hidden />
      </Link>
    </section>
  );
}
