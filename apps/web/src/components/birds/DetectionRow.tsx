import { ChevronRight, CircleAlert, CircleCheck, MicOff } from "lucide-react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { Detection } from "@companion/shared";
import { useConfig } from "@/app/config";
import { useLocale } from "@/hooks/useLocale";
import { formatPercent, formatRelative, formatTime, formatDateTime, speciesName } from "@/lib/format";
import { PlayButton } from "@/components/ui/PlayButton";
import { SpeciesImage } from "@/components/ui/SpeciesImage";
import { Tag } from "@/components/ui/Tag";
import { useRealtimeStore } from "@/stores/realtime";
import { cn } from "@/lib/cn";

/**
 * One detection in a list: photo, name, time, confidence, status and playback.
 * Detections without retained audio stay visible.
 */
export function DetectionRow({
  detection: d,
  timeStyle = "relative",
  now,
}: {
  detection: Detection;
  timeStyle?: "relative" | "time" | "datetime";
  now?: number;
}) {
  const { t } = useTranslation(["common", "recordings"]);
  const locale = useLocale();
  const cfg = useConfig();
  const fresh = useRealtimeStore((s) => s.freshIds.has(d.id));
  const name = speciesName(d.names, locale, d.scientificName);
  const time =
    timeStyle === "relative" ? formatRelative(d.timestamp, locale, now) : timeStyle === "time" ? formatTime(d.timestamp, locale) : formatDateTime(d.timestamp, locale);
  const canPlay = cfg.features.recordings && d.recordingStatus === "available";

  return (
    <li className={cn("relative flex items-center gap-3 rounded-2xl py-2 pr-1", fresh && "animate-highlight")}>
      <Link to={`/recordings/${d.id}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl after:absolute after:inset-0">
        <SpeciesImage src={`/api/v1/species/${d.speciesId}/image`} alt="" className="size-14 shrink-0 rounded-xl" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className={cn("truncate font-semibold", d.verificationStatus === "rejected" && "text-ink-muted line-through decoration-1")}>{name}</span>
            {d.category === "other" && <Tag>{t("birds:otherSounds")}</Tag>}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[0.9375rem] text-ink-muted tabular">
            <time dateTime={d.timestamp}>{time}</time>
            <span aria-hidden>·</span>
            <span>{t("confidence", { value: formatPercent(d.confidence, locale) })}</span>
            {d.verificationStatus === "confirmed" && (
              <CircleCheck className="size-4 text-success-fg" aria-label={t("verification.confirmed")} />
            )}
            {d.verificationStatus === "rejected" && (
              <CircleAlert className="size-4 text-danger" aria-label={t("verification.rejected")} />
            )}
            {d.recordingStatus === "unavailable" && <MicOff className="size-4" aria-label={t("noRecording")} />}
          </span>
        </span>
      </Link>
      <div className="relative z-10 flex items-center">
        {canPlay ? (
          <PlayButton
            size="sm"
            track={{ detectionId: d.id, speciesId: d.speciesId, title: name, subtitle: time, imageUrl: `/api/v1/species/${d.speciesId}/image` }}
          />
        ) : (
          <ChevronRight className="mx-3 size-5 text-ink-muted" aria-hidden />
        )}
      </div>
    </li>
  );
}
