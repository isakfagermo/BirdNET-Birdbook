import { Loader2, Pause, Play, Radio, X } from "lucide-react";
import { Link, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { usePlayerStore } from "@/stores/player";
import { useLiveStore } from "@/stores/live";
import { IconButton } from "@/components/ui/Button";
import { SpeciesImage } from "@/components/ui/SpeciesImage";
import { formatDuration } from "@/lib/format";
import { audioUrl } from "@/api/queries";
import { ClipSpectrogramStrip } from "@/components/audio/ClipSpectrogramStrip";
import { cn } from "@/lib/cn";

/**
 * Persistent mini-player shown while something is playing and the visitor
 * navigates elsewhere. Sits above the bottom navigation on phones.
 */
export function MiniPlayer() {
  const { t } = useTranslation(["common", "live"]);
  const location = useLocation();
  const track = usePlayerStore((s) => s.track);
  const status = usePlayerStore((s) => s.status);
  const error = usePlayerStore((s) => s.error);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const { toggle, stop, seek } = usePlayerStore.getState();
  const liveStatus = useLiveStore((s) => s.status);

  if (!track) return null;
  // The Live page has its own full controls.
  if (track.kind === "live" && location.pathname.startsWith("/live")) return null;

  const playing = status === "playing" || status === "loading";
  const isLive = track.kind === "live";
  const title = isLive ? t("player.liveGarden") : track.title;
  const subtitle = isLive
    ? t(`live:status.${liveStatus}`)
    : status === "error"
      ? t(error === "recordingDeleted" ? "errors:recordingDeleted" : "errors:audioFailed")
      : duration > 0
        ? t("player.position", { current: formatDuration(currentTime), total: formatDuration(duration) })
        : track.subtitle;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 px-3 lg:bottom-4 lg:left-64">
      <section
        aria-label={t("player.nowPlaying")}
        className="pointer-events-auto relative mx-auto max-w-xl overflow-hidden rounded-2xl border border-line bg-surface shadow-card animate-fade-in"
      >
        {!isLive && (
          // The recording as a spectrogram: bird calls show up as bright marks, so you can
          // see when the bird sings. Tap or drag to jump.
          <ClipSpectrogramStrip url={audioUrl(track.detectionId)} currentTime={currentTime} duration={duration} onSeek={seek} className="h-14 w-full" />
        )}
        <div className="flex items-center gap-3 p-2 pr-1">
        {isLive ? (
          <Link to="/live" className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-ink">
            <Radio className="size-6" aria-hidden />
          </Link>
        ) : (
          <Link to={`/recordings/${track.detectionId}`} className="shrink-0">
            <SpeciesImage src={track.imageUrl ?? ""} alt="" className="size-12 rounded-xl" />
          </Link>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{title}</p>
          <p className={cn("truncate text-[0.9375rem] text-ink-muted tabular", status === "error" && "text-danger")}>{subtitle}</p>
        </div>
        <IconButton label={playing ? t("pause") : t("play")} tone="primary" onClick={toggle} className="size-11">
          {status === "loading" ? (
            <Loader2 className="size-5 animate-spin" aria-hidden />
          ) : playing ? (
            <Pause className="size-5" fill="currentColor" aria-hidden />
          ) : (
            <Play className="size-5 translate-x-px" fill="currentColor" aria-hidden />
          )}
        </IconButton>
        <IconButton label={t("player.closePlayer")} onClick={stop}>
          <X className="size-5" aria-hidden />
        </IconButton>
        </div>
      </section>
    </div>
  );
}
