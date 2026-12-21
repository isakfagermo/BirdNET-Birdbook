import { useId, useMemo, useRef } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { Ear, Info, Loader2, Maximize2, Minimize2, MicOff, Play, Square, Volume2, VolumeX } from "lucide-react";
import { useConfig } from "@/app/config";
import { speciesImageUrl, useTodayQuery } from "@/api/queries";
import { IconButton } from "@/components/ui/Button";
import { PlayButton } from "@/components/ui/PlayButton";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { SpeciesImage } from "@/components/ui/SpeciesImage";
import { Skeleton } from "@/components/ui/Skeleton";
import { EmptyState, ErrorState } from "@/components/ui/States";
import { Tag } from "@/components/ui/Tag";
import { useLocale } from "@/hooks/useLocale";
import { useNow } from "@/hooks/useNow";
import { cn } from "@/lib/cn";
import { formatRelative, formatTime, speciesName } from "@/lib/format";
import { INTL_LOCALE } from "@/lib/i18n";
import { usePlayerStore } from "@/stores/player";
import { useRealtimeStore } from "@/stores/realtime";
import type { LiveStatus } from "@/stores/live";
import { Spectrogram } from "./Spectrogram";
import { useFullscreen } from "./useFullscreen";
import { useLiveControls } from "./useLiveControls";

const PILL_TONE: Record<LiveStatus, string> = {
  idle: "bg-surface-2 text-ink-muted",
  connecting: "bg-accent/20 text-accent-fg",
  live: "bg-success-fg/15 text-success-fg",
  reconnecting: "bg-accent/20 text-accent-fg",
  error: "bg-danger/10 text-danger",
  ended: "bg-surface-2 text-ink-muted",
};

export function LiveStatusPill({ status, className }: { status: LiveStatus; className?: string }) {
  const { t } = useTranslation("live");
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn("inline-flex min-h-8 items-center gap-2 rounded-full px-3 text-sm font-semibold", PILL_TONE[status], className)}
    >
      <span
        aria-hidden
        className={cn(
          "size-2 rounded-full bg-current",
          (status === "connecting" || status === "reconnecting") && "motion-safe:animate-pulse",
        )}
      />
      {t(`status.${status}`)}
    </span>
  );
}

export default function LivePage() {
  const { t } = useTranslation(["live", "common"]);
  const config = useConfig();
  const live = useLiveControls();

  if (!live.enabled) {
    return (
      <div className="animate-fade-in">
        <SectionHeader as="h1" title={t("live:title")} />
        <UnavailablePanel reason="disabled" />
      </div>
    );
  }

  return (
    <div className="animate-fade-in">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[2rem] leading-tight font-semibold text-ink">{t("live:title")}</h1>
        <LiveStatusPill status={live.liveStatus} />
      </div>

      <div className="grid gap-6 lg:grid-cols-5 lg:items-start">
        <div className="lg:col-span-3">
          <ListenPanel live={live} />
          <div className="mt-4 space-y-1 px-1 text-sm text-ink-muted">
            <p>{t("live:sessionLimit", { minutes: config.limits.maxLiveSessionMinutes })}</p>
            <p>{t("live:privacyNote")}</p>
          </div>
        </div>
        <div className="space-y-6 lg:col-span-2">
          <PossiblyHearing />
          <RecentBirds />
        </div>
      </div>
    </div>
  );
}

type LiveControls = ReturnType<typeof useLiveControls>;

function ListenPanel({ live }: { live: LiveControls }) {
  const { t } = useTranslation(["live", "common"]);
  const config = useConfig();
  const panelRef = useRef<HTMLElement>(null);
  const fs = useFullscreen(panelRef);
  const muted = usePlayerStore((s) => s.muted);
  const setMuted = usePlayerStore((s) => s.setMuted);
  const labelId = useId();
  const sourceId = useId();

  if (live.sourcesQuery.isPending) {
    return (
      <div className="rounded-card bg-surface p-4 shadow-card sm:p-6">
        <Skeleton className="h-56 w-full sm:h-72" />
        <Skeleton className="mx-auto mt-6 size-20 rounded-full" />
      </div>
    );
  }
  if (live.sourcesQuery.isError && !live.isActive) {
    return <ErrorState error={live.sourcesQuery.error} onRetry={() => void live.sourcesQuery.refetch()} />;
  }
  if (live.unavailableReason) return <UnavailablePanel reason={live.unavailableReason} />;

  const message =
    live.liveStatus === "ended" && live.reason === "sessionEnded"
      ? t("live:sessionEnded", { minutes: config.limits.maxLiveSessionMinutes })
      : live.liveStatus === "error" && live.reason
        ? live.reason === "retryFailed" || live.reason === "sessionEnded"
          ? t("live:retryFailed")
          : t(`live:unavailable.${live.reason}`)
        : null;
  const actionLabel = live.isActive ? t("live:stop") : t("live:listen");

  return (
    <section
      ref={panelRef}
      aria-label={t("live:title")}
      className={cn(
        "bg-surface",
        fs.isFullscreen ? "flex h-full flex-col p-4 sm:p-6" : "rounded-card p-4 shadow-card sm:p-6",
        fs.overlay && "fixed inset-0 z-50 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]",
      )}
    >
      {live.sources.length > 1 && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <label htmlFor={sourceId} className="font-medium">
            {t("live:source")}
          </label>
          <select
            id={sourceId}
            value={live.selected?.id ?? ""}
            onChange={(e) => live.selectSource(e.target.value)}
            className="min-h-12 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 text-ink sm:flex-none"
          >
            {live.sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <Spectrogram fill={fs.isFullscreen} className={fs.isFullscreen ? "flex-1" : undefined} />

      <div className="mt-6 flex items-center justify-center gap-6 sm:gap-8">
        <IconButton
          label={t("live:mute")}
          aria-pressed={muted}
          tone="subtle"
          onClick={() => setMuted(!muted)}
        >
          {muted ? <VolumeX className="size-6" aria-hidden /> : <Volume2 className="size-6" aria-hidden />}
        </IconButton>
        <button
          type="button"
          onClick={live.toggle}
          aria-labelledby={labelId}
          disabled={!live.available && !live.isActive}
          className="inline-flex size-20 shrink-0 items-center justify-center rounded-full bg-primary text-primary-ink shadow-card transition-transform duration-150 hover:bg-primary-hover active:scale-95 disabled:opacity-50"
        >
          {live.isLoading ? (
            <Loader2 className="size-8 animate-spin" aria-hidden />
          ) : live.isActive ? (
            <Square className="size-7" fill="currentColor" aria-hidden />
          ) : (
            <Play className="size-9 translate-x-0.5" fill="currentColor" aria-hidden />
          )}
        </button>
        <IconButton
          label={fs.isFullscreen ? t("live:exitFullscreen") : t("live:fullscreen")}
          tone="subtle"
          onClick={fs.toggle}
        >
          {fs.isFullscreen ? <Minimize2 className="size-6" aria-hidden /> : <Maximize2 className="size-6" aria-hidden />}
        </IconButton>
      </div>
      <p id={labelId} className="mt-2 text-center text-lg font-semibold">
        {actionLabel}
      </p>
      {live.isActive && live.selected && live.sources.length > 1 && (
        <p className="mt-0.5 text-center text-ink-muted">{t("live:nowListeningTo", { name: live.selected.name })}</p>
      )}
      <p className="mt-1 text-center text-sm text-ink-muted">{t("live:delayNote")}</p>

      {message && (
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-surface-2 p-3 text-ink">
          <Info className="mt-0.5 size-5 shrink-0 text-ink-muted" aria-hidden />
          {message}
        </p>
      )}
    </section>
  );
}

function UnavailablePanel({ reason }: { reason: "disabled" | "quiet-hours" | "upstream" | "capacity" }) {
  const { t } = useTranslation("live");
  return (
    <EmptyState icon={<MicOff className="size-6" aria-hidden />} title={t("unavailableTitle")} body={t(`unavailable.${reason}`)} />
  );
}

/** Unconfirmed, in-progress identifications. Always labelled as not confirmed. */
function PossiblyHearing() {
  const { t } = useTranslation("live");
  const locale = useLocale();
  const pending = useRealtimeStore((s) => s.pending);
  const names = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const p of pending) {
      if (p.status !== "active" || seen.has(p.speciesId)) continue;
      seen.add(p.speciesId);
      out.push(speciesName(p.names, locale, p.scientificName));
    }
    return out;
  }, [pending, locale]);

  if (names.length === 0) return null;
  const list = new Intl.ListFormat(INTL_LOCALE[locale], { style: "long", type: "conjunction" }).format(names);
  return (
    <section className="rounded-card border border-dashed border-line p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Ear className="size-5 text-ink-muted" aria-hidden />
        <h2 className="font-semibold">{t("possiblyHearingTitle")}</h2>
        <Tag tone="accent">{t("unconfirmed")}</Tag>
      </div>
      <p className="mt-1.5 text-ink">{list}</p>
      <p className="mt-1 text-sm text-ink-muted">{t("possiblyHearingHelp")}</p>
    </section>
  );
}

function RecentBirds() {
  const { t } = useTranslation(["live", "common"]);
  const config = useConfig();
  const locale = useLocale();
  const now = useNow();
  const today = useTodayQuery();
  const recent = today.data?.recent.slice(0, 6) ?? [];

  return (
    <section aria-labelledby="live-recent-heading" className="border-t border-line pt-6 lg:border-t-0 lg:pt-0">
      <SectionHeader id="live-recent-heading" title={t("live:recent")} as="h2" />
      {today.isPending ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : today.isError && !today.data ? (
        <ErrorState error={today.error} onRetry={() => void today.refetch()} compact />
      ) : recent.length === 0 ? (
        <EmptyState title={t("live:recentEmpty")} />
      ) : (
        <ul className="divide-y divide-line">
          {recent.map((d) => {
            const name = speciesName(d.names, locale, d.scientificName);
            const canPlay = config.features.recordings && d.recordingStatus === "available";
            return (
              <li key={d.id} className="flex items-center gap-3 py-2">
                <Link
                  to={`/birds/${encodeURIComponent(d.speciesId)}`}
                  className="flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-xl"
                >
                  <SpeciesImage src={speciesImageUrl(d.speciesId)} alt="" className="size-14 shrink-0 rounded-xl" />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{name}</span>
                    <span className="block text-[0.9375rem] text-ink-muted">
                      <time dateTime={d.timestamp} title={formatTime(d.timestamp, locale)}>
                        {formatRelative(d.timestamp, locale, now)}
                      </time>
                    </span>
                  </span>
                </Link>
                {canPlay && (
                  <PlayButton
                    track={{
                      detectionId: d.id,
                      speciesId: d.speciesId,
                      title: name,
                      subtitle: formatTime(d.timestamp, locale),
                      imageUrl: speciesImageUrl(d.speciesId),
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
