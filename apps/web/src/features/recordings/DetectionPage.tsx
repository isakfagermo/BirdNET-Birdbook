import { ArrowLeft, ChevronRight, CircleAlert, CircleCheck, Download, ImageOff, MicOff } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { Detection } from "@companion/shared";
import { useConfig } from "@/app/config";
import { audioUrl, spectrogramUrl, speciesImageUrl, useDetectionQuery } from "@/api/queries";
import { useLocale } from "@/hooks/useLocale";
import { formatDuration, formatLongDate, formatPercent, formatTimeWithSeconds, speciesName } from "@/lib/format";
import { usePlayerStore } from "@/stores/player";
import { PlayButton } from "@/components/ui/PlayButton";
import { SpeciesImage } from "@/components/ui/SpeciesImage";
import { Skeleton } from "@/components/ui/Skeleton";
import { ErrorState } from "@/components/ui/States";
import { Tag } from "@/components/ui/Tag";
import { cn } from "@/lib/cn";

export default function DetectionPage() {
  const { id = "" } = useParams();
  const { t } = useTranslation(["recordings", "common"]);
  const navigate = useNavigate();
  const q = useDetectionQuery(id);

  const back = (
    <button
      type="button"
      onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/recordings"))}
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
        <div className="flex items-center gap-4">
          <Skeleton className="size-20 rounded-2xl" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-5 w-1/3" />
          </div>
        </div>
        <Skeleton className="mt-6 aspect-[3/1] w-full rounded-2xl" />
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
  return (
    <div className="animate-fade-in">
      {back}
      <DetectionDetail d={q.data} />
    </div>
  );
}

function DetectionDetail({ d }: { d: Detection }) {
  const { t } = useTranslation(["recordings", "common", "birds"]);
  const locale = useLocale();
  const cfg = useConfig();
  const name = speciesName(d.names, locale, d.scientificName);
  const hasAudio = d.recordingStatus === "available";
  const canPlay = cfg.features.recordings && hasAudio;
  const showSpectrogram = cfg.features.spectrograms && cfg.features.recordings && (hasAudio || d.hasSpectrogram);
  const time = formatTimeWithSeconds(d.timestamp, locale);

  return (
    <article>
      <header className="flex items-center gap-4">
        <SpeciesImage src={speciesImageUrl(d.speciesId)} alt="" eager className="size-20 shrink-0 rounded-2xl" />
        <div className="min-w-0 flex-1">
          <h1 className={cn("text-[1.75rem] leading-tight font-semibold", d.verificationStatus === "rejected" && "text-ink-muted line-through decoration-2")}>
            {name}
          </h1>
          <p className="truncate text-ink-muted italic" lang="la">
            {d.scientificName}
          </p>
        </div>
        {canPlay && <PlayButton size="lg" track={{ detectionId: d.id, speciesId: d.speciesId, title: name, subtitle: time, imageUrl: speciesImageUrl(d.speciesId) }} />}
      </header>

      {d.verificationStatus === "rejected" && <Notice tone="danger" icon={<CircleAlert className="size-5" aria-hidden />}>{t("rejectedNote")}</Notice>}
      {d.recordingStatus === "unavailable" && <Notice icon={<MicOff className="size-5" aria-hidden />}>{t("noAudioNote")}</Notice>}
      {d.recordingStatus === "pending" && <Notice>{t("common:recordingPending")}</Notice>}

      {canPlay && <Scrubber detectionId={d.id} />}

      {showSpectrogram && <SpectrogramView d={d} name={name} />}

      <dl className="mt-6 grid gap-x-6 gap-y-4 rounded-2xl bg-surface p-5 shadow-card sm:grid-cols-2">
        <Meta label={t("time")}>
          <time dateTime={d.timestamp}>
            {formatLongDate(d.timestamp, locale)}, {time}
          </time>
        </Meta>
        <Meta label={t("common:confidenceShort")}>
          <span className="tabular">{formatPercent(d.confidence, locale)}</span>
          {d.confidence < 0.5 && <Tag className="ml-2">{t("uncertain")}</Tag>}
          <span className="mt-1 block text-[0.875rem] text-ink-muted">{t("common:confidenceHelp")}</span>
        </Meta>
        <Meta label={t("status")}>
          <span className="inline-flex items-center gap-1.5">
            {d.verificationStatus === "confirmed" && <CircleCheck className="size-5 text-success-fg" aria-hidden />}
            {d.verificationStatus === "rejected" && <CircleAlert className="size-5 text-danger" aria-hidden />}
            {t(`common:verification.${d.verificationStatus}`)}
          </span>
        </Meta>
        {d.sourceName && <Meta label={t("source")}>{d.sourceName}</Meta>}
        {d.category === "other" && (
          <Meta label={t("common:details")}>
            <Tag>{t("birds:otherSounds")}</Tag>
          </Meta>
        )}
      </dl>

      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        {d.category === "bird" && (
          <Link
            to={`/birds/${d.speciesId}`}
            className="flex min-h-12 flex-1 items-center justify-between rounded-xl bg-surface-2 px-4 font-medium hover:bg-surface-3"
          >
            {t("openSpecies")}
            <ChevronRight className="size-5" aria-hidden />
          </Link>
        )}
        {cfg.features.downloads && hasAudio && (
          <a
            href={`${audioUrl(d.id)}?download=1`}
            download
            className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 font-medium hover:bg-surface-2"
          >
            <Download className="size-5" aria-hidden />
            {t("download")}
          </a>
        )}
      </div>
    </article>
  );
}

function Notice({ children, icon, tone = "neutral" }: { children: React.ReactNode; icon?: React.ReactNode; tone?: "neutral" | "danger" }) {
  return (
    <p className={cn("mt-4 flex items-start gap-2 rounded-xl p-3", tone === "danger" ? "bg-danger/10 text-danger" : "bg-surface-2 text-ink")}>
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <span>{children}</span>
    </p>
  );
}

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[0.9375rem] text-ink-muted">{label}</dt>
      <dd className="mt-0.5 font-medium">{children}</dd>
    </div>
  );
}

/** Seek bar bound to the global player; only active while this detection is the current track. */
function Scrubber({ detectionId }: { detectionId: string }) {
  const { t } = useTranslation();
  const isCurrent = usePlayerStore((s) => s.track?.kind === "recording" && s.track.detectionId === detectionId);
  const currentTime = usePlayerStore((s) => (isCurrent ? s.currentTime : 0));
  const duration = usePlayerStore((s) => (isCurrent ? s.duration : 0));
  const seek = usePlayerStore((s) => s.seek);
  const max = duration > 0 ? duration : 1;
  return (
    <div className="mt-5">
      <input
        type="range"
        min={0}
        max={max}
        step={0.1}
        value={Math.min(currentTime, max)}
        disabled={!isCurrent || duration <= 0}
        onChange={(e) => seek(Number(e.target.value))}
        aria-label={t("player.seek")}
        aria-valuetext={t("player.position", { current: formatDuration(currentTime), total: formatDuration(duration) })}
        className="h-12 w-full accent-[var(--primary)] disabled:opacity-50"
      />
      <div className="flex justify-between text-[0.875rem] text-ink-muted tabular" aria-hidden>
        <span>{formatDuration(currentTime)}</span>
        <span>{duration > 0 ? formatDuration(duration) : "–:––"}</span>
      </div>
    </div>
  );
}

function SpectrogramView({ d, name }: { d: Detection; name: string }) {
  const { t } = useTranslation("recordings");
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const isCurrent = usePlayerStore((s) => s.track?.kind === "recording" && s.track.detectionId === d.id);
  const progress = usePlayerStore((s) => (isCurrent && s.duration > 0 ? Math.min(1, s.currentTime / s.duration) : null));

  return (
    <figure className="mt-5">
      <figcaption className="mb-2 font-semibold">{t("spectrogram")}</figcaption>
      <div className="relative aspect-[3/1] overflow-hidden rounded-2xl bg-[#0b1026]">
        {state !== "error" && (
          <img
            key={attempt}
            src={spectrogramUrl(d.id, "lg")}
            alt={t("spectrogramAlt", { name })}
            decoding="async"
            onLoad={() => setState("ready")}
            onError={() => {
              // The station may still be generating the image; retry once after a short pause.
              if (attempt < 1) setTimeout(() => setAttempt((a) => a + 1), 2500);
              else setState("error");
            }}
            className={cn("absolute inset-0 size-full object-fill transition-opacity", state === "ready" ? "opacity-100" : "opacity-0")}
          />
        )}
        {state === "loading" && (
          <div className="absolute inset-0 flex items-center justify-center text-white/80">
            <span className="animate-pulse">{t("spectrogramLoading")}</span>
          </div>
        )}
        {state === "error" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/80">
            <ImageOff className="size-8" aria-hidden />
            {t("spectrogramUnavailable")}
          </div>
        )}
        {state === "ready" && progress !== null && (
          <div aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-white/90 shadow-[0_0_6px_rgba(255,255,255,0.8)]" style={{ left: `${progress * 100}%` }} />
        )}
      </div>
    </figure>
  );
}
