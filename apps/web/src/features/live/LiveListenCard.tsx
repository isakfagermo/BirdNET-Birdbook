import { useEffect, useId, useRef } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { Loader2, Play, Radio, Square } from "lucide-react";
import { cn } from "@/lib/cn";
import { useLiveStore } from "@/stores/live";
import { createTimeDomainBuffer, readLiveLevel } from "./levels";
import { useLiveControls } from "./useLiveControls";

const BAR_COUNT = 36;
const SAMPLE_MS = 100;
const IDLE_SCALE = 0.08;

/**
 * Home page card: one tap starts live listening without leaving the page. The
 * bars show the real recent sound level (analyser RMS or the server level
 * stream) and stay flat when nothing plays. Talks only to stores, so it does
 * not pull hls.js into the home bundle.
 */
export function LiveListenCard() {
  const { t } = useTranslation("live");
  const titleId = useId();
  const live = useLiveControls();
  const barsRef = useRef<HTMLDivElement>(null);
  const playing = useLiveStore((s) => s.status === "live") && live.isActive && !live.isLoading;

  // Rolling level history from real audio data.
  useEffect(() => {
    const bars = barsRef.current ? (Array.from(barsRef.current.children) as HTMLElement[]) : [];
    const history = new Array<number>(BAR_COUNT).fill(0);
    const render = () => {
      for (let i = 0; i < bars.length; i++) {
        const v = history[i] ?? 0;
        bars[i]!.style.transform = `scaleY(${Math.max(IDLE_SCALE, Math.min(1, v / 100)).toFixed(3)})`;
      }
    };
    render();
    if (!playing) return;
    const buf = { current: createTimeDomainBuffer(useLiveStore.getState().analyser) };
    const id = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      history.shift();
      history.push(readLiveLevel(buf));
      render();
    }, SAMPLE_MS);
    return () => clearInterval(id);
  }, [playing]);

  if (!live.enabled) return null;

  const statusText = live.isActive || live.liveStatus === "error" || live.liveStatus === "ended"
    ? t(`status.${live.liveStatus}`)
    : t("cardSubtitle");
  const unavailable = live.unavailableReason && !live.isActive;
  const pending = live.sourcesQuery.isPending;

  return (
    <section
      aria-labelledby={titleId}
      className="relative overflow-hidden rounded-card bg-primary p-5 text-primary-ink shadow-card"
    >
      <div className="flex items-center gap-4">
        <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary-ink/12" aria-hidden>
          <Radio className="size-6" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-xl font-semibold leading-tight">
            {/* The whole card links to the full live view; the play button sits above the link. */}
            <Link
              to="/live"
              className="outline-none after:absolute after:inset-0 after:rounded-card focus-visible:after:outline-3 focus-visible:after:outline-offset-[-3px] focus-visible:after:outline-primary-ink"
            >
              {t("title")}
            </Link>
          </h2>
          <p className="mt-0.5 text-primary-ink/85" aria-live="polite">
            {unavailable ? t(`unavailable.${live.unavailableReason}`) : statusText}
          </p>
        </div>
        {!unavailable && (
          <button
            type="button"
            onClick={live.toggle}
            disabled={pending || (!live.available && !live.isActive)}
            aria-label={live.isActive ? t("stop") : t("listen")}
            title={live.isActive ? t("stop") : t("listen")}
            className="relative z-10 inline-flex size-14 shrink-0 items-center justify-center rounded-full bg-primary-ink text-primary shadow-sm transition-transform duration-150 active:scale-95 disabled:opacity-60 focus-visible:outline-primary-ink"
          >
            {live.isLoading || pending ? (
              <Loader2 className="size-6 animate-spin" aria-hidden />
            ) : live.isActive ? (
              <Square className="size-5" fill="currentColor" aria-hidden />
            ) : (
              <Play className="size-6 translate-x-0.5" fill="currentColor" aria-hidden />
            )}
          </button>
        )}
      </div>
      <div ref={barsRef} className="mt-5 flex h-10 items-end gap-[3px]" aria-hidden>
        {Array.from({ length: BAR_COUNT }, (_, i) => (
          <span
            key={i}
            className={cn("h-full flex-1 origin-bottom rounded-full bg-primary-ink", playing ? "opacity-80" : "opacity-35")}
            style={{ transform: `scaleY(${IDLE_SCALE})` }}
          />
        ))}
      </div>
    </section>
  );
}
