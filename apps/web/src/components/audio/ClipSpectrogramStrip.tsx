import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { infernoLut } from "@/features/live/colormap";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/cn";
import { loadClipSpectrogram, type ClipSpectrogram } from "./clipSpectrogram";

/**
 * The whole recording as a small spectrogram with a moving playhead. The part
 * already played is shown at full brightness, the rest dimmed. Tap or drag to
 * seek; a transparent range input on top gives keyboard and screen-reader access.
 * Falls back to a plain progress bar if the audio cannot be analysed.
 */
export function ClipSpectrogramStrip({
  url,
  currentTime,
  duration,
  onSeek,
  className,
}: {
  url: string;
  currentTime: number;
  duration: number;
  onSeek: (t: number) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<{ url: string; spec?: ClipSpectrogram; failed?: boolean }>({ url });
  if (state.url !== url) setState({ url });

  useEffect(() => {
    let cancelled = false;
    loadClipSpectrogram(url).then(
      (spec) => !cancelled && setState({ url, spec }),
      () => !cancelled && setState({ url, failed: true }),
    );
    return () => {
      cancelled = true;
    };
  }, [url]);

  const spec = state.url === url ? state.spec : undefined;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !spec) return;
    canvas.width = spec.columns;
    canvas.height = spec.rows;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(spec.columns, spec.rows);
    const px = new Uint32Array(img.data.buffer);
    const lut = infernoLut();
    for (let c = 0; c < spec.columns; c++) {
      for (let r = 0; r < spec.rows; r++) {
        // Row 0 is the lowest frequency: draw it at the bottom.
        px[(spec.rows - 1 - r) * spec.columns + c] = lut[spec.data[c * spec.rows + r]!]!;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [spec]);

  const total = duration > 0 ? duration : (spec?.duration ?? 0);
  const progress = total > 0 ? Math.min(1, currentTime / total) : 0;
  const failed = state.url === url && state.failed;

  return (
    <div className={cn("relative overflow-hidden bg-[#10142a] has-[:focus-visible]:outline-3 has-[:focus-visible]:-outline-offset-3 has-[:focus-visible]:outline-[var(--focus)]", className)}>
      {!failed && (
        <canvas
          ref={canvasRef}
          aria-hidden
          className={cn("absolute inset-0 size-full transition-opacity duration-300", spec ? "opacity-100" : "opacity-0")}
        />
      )}
      {!spec && !failed && <div aria-hidden className="absolute inset-0 animate-pulse bg-white/5" />}
      {failed && (
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-1 bg-white/15">
          <div className="h-full bg-primary-fg" style={{ width: `${progress * 100}%` }} />
        </div>
      )}
      {/* Not yet played: dimmed. */}
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 bg-[#10142a]/55" style={{ left: `${progress * 100}%` }} />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)]"
        style={{ left: `${progress * 100}%` }}
      />
      {total > 0 && (
        <input
          type="range"
          min={0}
          max={total}
          step={0.1}
          value={Math.min(currentTime, total)}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label={t("player.seek")}
          aria-valuetext={t("player.position", { current: formatDuration(currentTime), total: formatDuration(total) })}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
        />
      )}
    </div>
  );
}
