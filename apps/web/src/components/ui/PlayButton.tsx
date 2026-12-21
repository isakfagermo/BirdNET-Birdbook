import { Loader2, Pause, Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { usePlayerStore, type RecordingTrack } from "@/stores/player";

interface Props {
  track: Omit<RecordingTrack, "kind">;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const sizeClass = { sm: "size-12", md: "size-12", lg: "size-14" };
const innerClass = { sm: "size-8", md: "size-10", lg: "size-14" };
const iconClass = { sm: "size-4", md: "size-5", lg: "size-6" };

/**
 * One-tap playback of a recorded detection. The touch target is always at
 * least 48×48 px even when the visible circle is smaller.
 */
export function PlayButton({ track, size = "md", className }: Props) {
  const { t } = useTranslation();
  const isCurrent = usePlayerStore((s) => s.track?.kind === "recording" && s.track.detectionId === track.detectionId);
  const status = usePlayerStore((s) => s.status);
  const playRecording = usePlayerStore((s) => s.playRecording);
  const active = isCurrent && (status === "playing" || status === "loading");
  const loading = isCurrent && status === "loading";
  const label = active ? t("pauseRecordingOf", { name: track.title }) : t("playRecordingOf", { name: track.title });

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        playRecording(track);
      }}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={cn("relative inline-flex shrink-0 items-center justify-center rounded-full group", sizeClass[size], className)}
    >
      <span
        className={cn(
          "inline-flex items-center justify-center rounded-full bg-primary text-primary-ink transition-transform duration-150 group-active:scale-95 group-hover:bg-primary-hover",
          innerClass[size],
        )}
      >
        {loading ? (
          <Loader2 className={cn(iconClass[size], "animate-spin")} aria-hidden />
        ) : active ? (
          <Pause className={iconClass[size]} fill="currentColor" aria-hidden />
        ) : (
          <Play className={cn(iconClass[size], "translate-x-[1px]")} fill="currentColor" aria-hidden />
        )}
      </span>
    </button>
  );
}
