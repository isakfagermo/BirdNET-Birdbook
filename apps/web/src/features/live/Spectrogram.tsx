import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";
import { useLiveStore } from "@/stores/live";
import { usePlayerStore } from "@/stores/player";
import { cn } from "@/lib/cn";
import { INFERNO_CSS_GRADIENT, infernoLut, packRgba } from "./colormap";
import { createTimeDomainBuffer, readLiveLevel } from "./levels";

/** Visible frequency range (linear axis). */
export const MAX_FREQUENCY_HZ = 12_000;
/** Seconds of history across the full width. */
export const WINDOW_SECONDS = 12;
const FREQ_TICKS_KHZ = [12, 9, 6, 3, 0];
const LEVEL_TICKS = [100, 75, 50, 25, 0];
const TIME_TICKS = [12, 9, 6, 3, 0];
/** Spectrogram background (very dark navy, same in light and dark themes). */
export const SPECTROGRAM_BG = "#10142a";
const BG_RGB: [number, number, number] = [16, 20, 42];

function deviceProfile() {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const lowEnd = (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 2;
  return { dprCap: lowEnd ? 1 : 2, maxPixels: lowEnd ? 600_000 : 2_400_000 };
}

/** Map each canvas row (top = highest frequency) to an FFT bin. */
export function rowToBinMap(rows: number, binCount: number, sampleRate: number, maxHz = MAX_FREQUENCY_HZ): Uint16Array {
  const map = new Uint16Array(Math.max(0, rows));
  const nyquist = sampleRate / 2;
  for (let y = 0; y < rows; y++) {
    const freq = maxHz * (1 - (y + 0.5) / rows);
    const bin = Math.round((freq / nyquist) * (binCount - 1));
    map[y] = Math.max(0, Math.min(binCount - 1, bin));
  }
  return map;
}

/**
 * Real-time scrolling spectrogram drawn from the actual audio (Web Audio
 * AnalyserNode). Where the browser's analyser cannot read the stream (WebKit
 * with natively played HLS), it shows a scrolling history of the real sound
 * level from the server instead. It never draws decorative animation.
 */
export function Spectrogram({ fill = false, className }: { fill?: boolean; className?: string }) {
  const { t } = useTranslation("live");
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const analyser = useLiveStore((s) => s.analyser);
  const analyserWorks = useLiveStore((s) => s.analyserWorks);
  const sampleRate = useLiveStore((s) => s.sampleRate);
  const liveStatus = useLiveStore((s) => s.status);
  const isLiveTrack = usePlayerStore((s) => s.track?.kind === "live");
  const playerStatus = usePlayerStore((s) => s.status);
  const [hasDrawn, setHasDrawn] = useState(false);

  const mode: "spectrum" | "level" = analyser && analyserWorks !== false ? "spectrum" : "level";
  const running = isLiveTrack && playerStatus === "playing" && liveStatus === "live";

  const runningRef = useRef(running);
  const loopRef = useRef<{ start(): void; stop(): void } | null>(null);
  const drewRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const { dprCap, maxPixels } = deviceProfile();
    const lut = infernoLut();
    const bg = packRgba(...BG_RGB);
    const binCount = analyser?.frequencyBinCount ?? 512;
    // Continue from whatever the canvas already shows (e.g. after a mode change).
    let width = drewRef.current ? canvas.width : 0;
    let height = drewRef.current ? canvas.height : 0;
    let rowBins = rowToBinMap(height, binCount, sampleRate);
    let column: ImageData | null = height > 0 ? ctx.createImageData(1, height) : null;
    let columnView = column ? new Uint32Array(column.data.buffer) : new Uint32Array(0);
    const freq = new Uint8Array(binCount);
    const levelBuf = { current: createTimeDomainBuffer(analyser) };
    let acc = 0;
    let last = 0;
    let raf = 0;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      let dpr = Math.min(window.devicePixelRatio || 1, dprCap);
      if (rect.width * rect.height * dpr * dpr > maxPixels) dpr = Math.sqrt(maxPixels / (rect.width * rect.height));
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (w === width && h === height) return;
      // Keep the existing picture when resizing (e.g. entering full screen). The
      // time window always spans the full width, so stretching keeps the time scale.
      let snapshot: HTMLCanvasElement | null = null;
      if (width > 0 && height > 0 && drewRef.current) {
        snapshot = document.createElement("canvas");
        snapshot.width = width;
        snapshot.height = height;
        snapshot.getContext("2d")?.drawImage(canvas, 0, 0);
      }
      width = w;
      height = h;
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = SPECTROGRAM_BG;
      ctx.fillRect(0, 0, w, h);
      if (snapshot) ctx.drawImage(snapshot, 0, 0, w, h);
      column = ctx.createImageData(1, h);
      columnView = new Uint32Array(column.data.buffer);
      rowBins = rowToBinMap(h, binCount, sampleRate);
    };

    const drawColumns = (n: number) => {
      if (!column) return;
      if (mode === "spectrum" && analyser) {
        analyser.getByteFrequencyData(freq);
        for (let y = 0; y < height; y++) columnView[y] = lut[freq[rowBins[y]!]!]!;
      } else {
        // Real sound level (server-side level stream), drawn as a bar from the bottom.
        const level = readLiveLevel(levelBuf);
        const barTop = Math.round(height * (1 - level / 100));
        const color = lut[Math.round(40 + (level / 100) * 215)]!;
        for (let y = 0; y < height; y++) columnView[y] = y >= barTop ? color : bg;
      }
      for (let i = 0; i < n; i++) ctx.putImageData(column, width - n + i, 0);
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      if (width === 0) return;
      acc += (dt * width) / WINDOW_SECONDS;
      const n = Math.min(width, Math.floor(acc));
      if (n <= 0) return;
      acc -= n;
      // Self-blit: shift the existing picture left by n device pixels.
      ctx.globalCompositeOperation = "copy";
      ctx.drawImage(canvas, -n, 0);
      ctx.globalCompositeOperation = "source-over";
      drawColumns(n);
      if (!drewRef.current) {
        drewRef.current = true;
        setHasDrawn(true);
      }
    };

    // Render only while live audio actually plays and the page is visible.
    const start = () => {
      if (raf || !runningRef.current || document.visibilityState !== "visible") return;
      last = 0;
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    loopRef.current = { start, stop };
    const onVisibility = () => (document.visibilityState === "visible" ? start() : stop());

    resize();
    const ro = new ResizeObserver(() => resize());
    ro.observe(container);
    document.addEventListener("visibilitychange", onVisibility);
    start();
    return () => {
      stop();
      loopRef.current = null;
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [analyser, mode, sampleRate]);

  useEffect(() => {
    runningRef.current = running;
    if (running) loopRef.current?.start();
    else loopRef.current?.stop();
  }, [running]);

  const ticks = mode === "spectrum" ? FREQ_TICKS_KHZ : LEVEL_TICKS;
  const unit = mode === "spectrum" ? t("khz") : "%";
  const idle = !running && !hasDrawn;

  return (
    <div className={cn("flex min-h-0 flex-col", fill && "h-full", className)}>
      <div className={cn("flex min-h-0 gap-2", fill ? "flex-1" : "h-56 sm:h-72")}>
        <div className="flex w-9 shrink-0 flex-col text-right text-xs leading-none text-ink-muted tabular" aria-hidden>
          <span className="-mt-0.5 mb-1 font-medium">{unit}</span>
          <div className="flex flex-1 flex-col justify-between">
            {ticks.map((v) => (
              <span key={v}>{v}</span>
            ))}
          </div>
        </div>
        <div
          ref={containerRef}
          className="relative min-w-0 flex-1 overflow-hidden rounded-xl"
          style={{ backgroundColor: SPECTROGRAM_BG }}
        >
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={mode === "spectrum" ? t("spectrogramLabel") : t("levelHistoryLabel")}
            className="absolute inset-0 size-full"
          />
          {idle && (
            <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-base text-white/80">
              {t("spectrogramIdle")}
            </p>
          )}
        </div>
      </div>
      <div className="mt-1.5 flex justify-between pl-11 text-xs leading-none text-ink-muted tabular" aria-hidden>
        {TIME_TICKS.map((s) => (
          <span key={s}>{s === 0 ? t("now") : t("secondsAgo", { s })}</span>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3 pl-11">
        <div className="flex items-center gap-2 text-sm text-ink-muted">
          <span>{mode === "spectrum" ? t("legendQuiet") : t("levelLow")}</span>
          <span
            className="h-2.5 w-24 rounded-full"
            style={{ backgroundImage: `linear-gradient(to right, ${INFERNO_CSS_GRADIENT})` }}
            role="img"
            aria-label={t("legendLabel")}
          />
          <span>{mode === "spectrum" ? t("legendLoud") : t("levelHigh")}</span>
        </div>
        <LevelMeter active={running} />
      </div>
      {analyserWorks === false && isLiveTrack && (
        <p className="mt-3 flex items-start gap-2 pl-11 text-sm text-ink-muted">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("spectrogramUnsupported")}
        </p>
      )}
    </div>
  );
}

/** Sound level indicator from real data (analyser RMS, or the level stream as fallback). */
export function LevelMeter({ active, className }: { active: boolean; className?: string }) {
  const { t } = useTranslation("live");
  const barRef = useRef<HTMLSpanElement>(null);
  const meterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const bar = barRef.current;
    const meter = meterRef.current;
    if (!bar || !meter) return;
    if (!active) {
      bar.style.transform = "scaleX(0)";
      meter.setAttribute("aria-valuenow", "0");
      return;
    }
    const buf = { current: createTimeDomainBuffer(useLiveStore.getState().analyser) };
    let raf = 0;
    let smoothed = 0;
    let lastAria = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const level = readLiveLevel(buf);
      // Fast attack, slower release so the meter is readable.
      smoothed = level > smoothed ? level : smoothed * 0.9 + level * 0.1;
      bar.style.transform = `scaleX(${(smoothed / 100).toFixed(3)})`;
      if (now - lastAria > 1000) {
        lastAria = now;
        meter.setAttribute("aria-valuenow", String(Math.round(smoothed)));
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);

  return (
    <div className={cn("flex items-center gap-2 text-sm text-ink-muted", className)}>
      <span id="live-level-label">{t("level")}</span>
      <div
        ref={meterRef}
        role="meter"
        aria-labelledby="live-level-label"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={0}
        className="relative h-2.5 w-28 overflow-hidden rounded-full bg-surface-2"
      >
        <span ref={barRef} className="absolute inset-0 origin-left rounded-full bg-success-fg" style={{ transform: "scaleX(0)" }} />
      </div>
    </div>
  );
}
