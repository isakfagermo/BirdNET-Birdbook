import { useEffect } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type Hls from "hls.js";
// The light build (no subtitles/EME/alt-audio) is all an audio-only fMP4 stream needs.
import type { LiveSession } from "@companion/shared";
import { ApiError, apiRequest } from "@/api/client";
import { queryKeys } from "@/api/queries";
import { usePlayerStore, type PlaybackStatus } from "@/stores/player";
import { useLiveStore, type LiveStatus } from "@/stores/live";
import {
  initialAnalyserHealth,
  isAllZero,
  stepAnalyserHealth,
  type AnalyserHealthState,
} from "@/features/live/analyserHealth";

/**
 * Persistent live-audio engine, mounted once in the app shell so listening
 * survives in-app navigation.
 *
 * It owns the single <audio> element, the hls.js instance (lazy-loaded, so it
 * is code-split from the main bundle) and the Web Audio graph:
 *
 *   MediaElementSource → highpass 20 Hz → AnalyserNode → output gain → speakers
 *
 * The analyser sits before the output gain so muting never blanks the
 * spectrogram. The engine reacts to the global player store and publishes its
 * state (status, analyser, level, session expiry) to the live store.
 *
 * Live audio never continues in the background: when the page is hidden (screen
 * locked, app switched) or unloaded, everything is torn down and the session is
 * released. It does not resume by itself.
 */

/* ------------------------------------------------------------------------- */
/* Audio element and Web Audio graph (singletons; MediaElementSource is one-shot) */
/* ------------------------------------------------------------------------- */

interface Graph {
  analyser: AnalyserNode;
  output: GainNode;
}

let audioEl: HTMLAudioElement | null = null;
let audioCtx: AudioContext | null = null;
let audioCtxFailed = false;
let graph: Graph | null = null;
/** Once the analyser has produced real data in this page, it is known to work. */
let analyserProven = false;

function getAudioElement(): HTMLAudioElement {
  if (!audioEl) {
    const el = document.createElement("audio");
    el.preload = "none";
    // Required for ManagedMediaSource on iOS when no AirPlay alternative is offered.
    el.disableRemotePlayback = true;
    el.setAttribute("playsinline", "");
    audioEl = el;
  }
  return audioEl;
}

function getAudioContext(): AudioContext | null {
  if (audioCtx || audioCtxFailed) return audioCtx;
  try {
    const Ctor =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error("no AudioContext");
    audioCtx = new Ctor({ latencyHint: "playback" });
  } catch {
    audioCtxFailed = true;
    audioCtx = null;
  }
  return audioCtx;
}

/** Resume the AudioContext, but never hang if the browser blocks it. */
async function resumeWithTimeout(ctx: AudioContext, ms: number): Promise<void> {
  if (ctx.state === "running") return;
  await Promise.race([ctx.resume().catch(() => undefined), new Promise((r) => setTimeout(r, ms))]);
}

function ensureGraph(): Graph | null {
  if (graph) return graph;
  const ctx = getAudioContext();
  if (!ctx) return null;
  try {
    const source = ctx.createMediaElementSource(getAudioElement());
    const highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 20;
    highpass.Q.value = 1;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.8;
    const output = ctx.createGain();
    source.connect(highpass);
    highpass.connect(analyser);
    analyser.connect(output);
    output.connect(ctx.destination);
    graph = { analyser, output };
  } catch {
    graph = null;
  }
  return graph;
}

/**
 * Call synchronously inside the user's tap, before asking the player store to
 * start live audio. Resumes the AudioContext and "blesses" the media element
 * for later playback on iOS. Never starts any sound by itself.
 */
export function unlockLiveAudio(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state !== "running") void ctx.resume().catch(() => undefined);
  const el = getAudioElement();
  if (!controller.active && !el.getAttribute("src")) {
    try {
      el.load();
    } catch {
      /* ignore */
    }
  }
}

/* ------------------------------------------------------------------------- */
/* hls.js (code-split)                                                        */
/* ------------------------------------------------------------------------- */

type HlsCtor = typeof Hls;
let hlsPromise: Promise<HlsCtor | null> | null = null;
function loadHls(): Promise<HlsCtor | null> {
  return (hlsPromise ??= import("hls.js/light").then(
    (m) => m.default,
    () => {
      hlsPromise = null;
      return null;
    },
  ));
}

/** Tuned for BirdNET-Go's ~2 s AAC segments (values match BirdNET-Go's own player). */
const HLS_CONFIG = {
  lowLatencyMode: false,
  liveSyncDurationCount: 2,
  liveMaxLatencyDurationCount: 10,
  maxBufferHole: 1.0,
  backBufferLength: 10,
  maxBufferLength: 30,
  nudgeMaxRetry: 5,
  nudgeOffset: 0.2,
  maxFragLookUpTolerance: 0.5,
  highBufferWatchdogPeriod: 5,
  enableWorker: true,
  preferManagedMediaSource: true,
} as const;

/* ------------------------------------------------------------------------- */
/* Controller                                                                 */
/* ------------------------------------------------------------------------- */

const MAX_RETRIES = 5;
const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000];
/** Playback must stay healthy this long before retry counters reset. */
const STABLE_MS = 10_000;
/** Treat a stall longer than this as a failure. */
const STALL_MS = 12_000;
const HEALTH_INTERVAL_MS = 200;

type FailReason = NonNullable<ReturnType<typeof useLiveStore.getState>["reason"]>;

let selfUpdate = false;
/** Update the player store from the engine without re-triggering our own subscription. */
function setPlayerStatus(status: PlaybackStatus, error?: string) {
  const p = usePlayerStore.getState();
  if (p.track?.kind !== "live") return;
  selfUpdate = true;
  try {
    p._setStatus(status, error);
  } finally {
    selfUpdate = false;
  }
}

function setLive(partial: Parameters<ReturnType<typeof useLiveStore.getState>["set"]>[0]) {
  useLiveStore.getState().set(partial);
}

function releaseSession(id: string) {
  // keepalive lets the request finish even while the page is being hidden or unloaded.
  void fetch(`/api/v1/live/sessions/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "same-origin",
    keepalive: true,
  }).catch(() => undefined);
}

function reasonForCreateError(err: unknown): FailReason | "retry" {
  if (!(err instanceof ApiError)) return "retry";
  switch (err.message) {
    case "feature_disabled":
      return "disabled";
    case "live_quiet_hours":
      return "quiet-hours";
    case "live_capacity":
      return "capacity";
  }
  if (err.kind === "notFound" || err.kind === "bad" || err.kind === "disabled") return "upstream";
  return "retry";
}

class LiveController {
  active = false;
  sourceId: string | null = null;
  queryClient: QueryClient | null = null;
  mediaTitle = "";

  private gen = 0;
  private session: LiveSession | null = null;
  private hls: Hls | null = null;
  private usingGraph = false;
  private retries = 0;
  private recreatedOnce = false;
  private mediaRecovered = false;
  private lastInternalPause = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;
  private stallTimer: ReturnType<typeof setTimeout> | undefined;
  private stableTimer: ReturnType<typeof setTimeout> | undefined;
  private healthTimer: ReturnType<typeof setInterval> | undefined;
  private health: AnalyserHealthState = initialAnalyserHealth();
  private freq: Uint8Array<ArrayBuffer> = new Uint8Array(512);
  private levelSource: EventSource | null = null;
  private listenersAttached = false;

  /** Start (or restart) listening to a microphone. */
  start(sourceId: string) {
    this.attachListeners();
    this.teardown();
    this.active = true;
    this.sourceId = sourceId;
    this.retries = 0;
    this.recreatedOnce = false;
    this.mediaRecovered = false;
    unlockLiveAudio();
    setLive({ status: "connecting", reason: undefined, level: 0, sessionExpiresAt: null });
    void this.connect(++this.gen);
  }

  /** Stop completely and release the session. */
  stop(status: LiveStatus = "idle", reason?: FailReason) {
    this.gen++;
    this.active = false;
    this.teardown();
    setLive({ status, reason, level: 0, sessionExpiresAt: null });
  }

  applyMuted() {
    const muted = usePlayerStore.getState().muted;
    const el = getAudioElement();
    if (graph && this.usingGraph) {
      el.muted = false;
      graph.output.gain.value = muted ? 0 : 1;
    } else {
      el.muted = muted;
    }
  }

  private async connect(g: number) {
    const sourceId = this.sourceId;
    if (!sourceId) return;
    let session: LiveSession;
    try {
      session = await apiRequest<LiveSession>("POST", "/api/v1/live/sessions", { sourceId }, { timeoutMs: 30_000 });
    } catch (err) {
      if (g !== this.gen) return;
      const r = reasonForCreateError(err);
      if (r === "retry") this.scheduleRetry();
      else {
        void this.queryClient?.invalidateQueries({ queryKey: queryKeys.liveSources });
        this.fail(r);
      }
      return;
    }
    if (g !== this.gen) {
      releaseSession(session.id);
      return;
    }
    this.session = session;
    setLive({ sessionExpiresAt: session.expiresAt });
    this.scheduleExpiry(session.expiresAt);
    await this.attach(session, g);
  }

  private async attach(session: LiveSession, g: number) {
    const el = getAudioElement();
    const HlsClass = await loadHls();
    if (g !== this.gen) return;
    const useHls = !!HlsClass && HlsClass.isSupported();

    let analyser: AnalyserNode | null = null;
    if (useHls) {
      // Only tap the element on the MSE/ManagedMediaSource path: WebKit cannot
      // analyse natively played HLS, and capturing the element there risks silence.
      const ctx = getAudioContext();
      if (ctx) await resumeWithTimeout(ctx, 2000);
      if (g !== this.gen) return;
      if (ctx && (graph || ctx.state === "running")) analyser = ensureGraph()?.analyser ?? null;
    }
    this.usingGraph = !!analyser;
    setLive({
      analyser: analyser ?? useLiveStore.getState().analyser,
      sampleRate: audioCtx?.sampleRate ?? 48000,
      ...(analyser ? {} : { analyserWorks: false }),
    });
    this.applyMuted();

    if (useHls && HlsClass) {
      const hls = new HlsClass(HLS_CONFIG);
      this.hls = hls;
      hls.on(HlsClass.Events.ERROR, (_evt, data) => {
        if (g !== this.gen || !data.fatal) return;
        if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR && !this.mediaRecovered) {
          this.mediaRecovered = true;
          hls.recoverMediaError();
          return;
        }
        if (data.type === HlsClass.ErrorTypes.NETWORK_ERROR && !this.recreatedOnce) {
          // The session may have expired server-side: recreate it once before counting a retry.
          this.recreatedOnce = true;
          this.reconnect(0);
          return;
        }
        this.scheduleRetry();
      });
      hls.attachMedia(el);
      hls.loadSource(session.playlistUrl);
    } else {
      el.src = session.playlistUrl;
    }

    if (analyser && !analyserProven) this.startHealthChecks(analyser);
    if (!analyser || useLiveStore.getState().analyserWorks === false) this.openLevelStream();
    this.play(g);
  }

  private play(g: number) {
    const el = getAudioElement();
    el.play().catch((err: unknown) => {
      if (g !== this.gen) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (err instanceof DOMException && err.name === "NotAllowedError") {
        // Autoplay was blocked: wait for another tap instead of retrying.
        this.stop("idle");
        setPlayerStatus("paused");
        return;
      }
      if (!this.hls) this.scheduleRetry();
    });
  }

  private reconnect(delayMs: number) {
    this.teardown();
    this.active = true;
    setLive({ status: "reconnecting" });
    setPlayerStatus("loading");
    const g = ++this.gen;
    this.retryTimer = setTimeout(() => {
      if (g === this.gen) void this.connect(g);
    }, delayMs);
  }

  private scheduleRetry() {
    if (this.retries >= MAX_RETRIES) {
      this.fail("retryFailed");
      return;
    }
    const base = BACKOFF_MS[Math.min(this.retries, BACKOFF_MS.length - 1)]!;
    this.retries++;
    this.reconnect(Math.round(base * (0.8 + Math.random() * 0.4)));
  }

  private fail(reason: FailReason) {
    this.stop("error", reason);
    setPlayerStatus("error", reason);
  }

  private scheduleExpiry(expiresAt: string) {
    clearTimeout(this.expiryTimer);
    const ms = Date.parse(expiresAt) - Date.now();
    if (!Number.isFinite(ms)) return;
    this.expiryTimer = setTimeout(
      () => {
        if (!this.active) return;
        this.stop("ended", "sessionEnded");
        setPlayerStatus("paused");
      },
      Math.max(0, Math.min(ms, 2_147_000_000)),
    );
  }

  /* --------------------------- media element events --------------------------- */

  private attachListeners() {
    if (this.listenersAttached) return;
    this.listenersAttached = true;
    const el = getAudioElement();
    el.addEventListener("playing", () => {
      if (!this.active) return;
      clearTimeout(this.stallTimer);
      setLive({ status: "live", reason: undefined });
      setPlayerStatus("playing");
      this.updateMediaSession();
      clearTimeout(this.stableTimer);
      this.stableTimer = setTimeout(() => {
        this.retries = 0;
        this.recreatedOnce = false;
        this.mediaRecovered = false;
      }, STABLE_MS);
    });
    el.addEventListener("waiting", () => {
      if (!this.active || usePlayerStore.getState().status !== "playing") return;
      setPlayerStatus("loading");
      clearTimeout(this.stableTimer);
      clearTimeout(this.stallTimer);
      this.stallTimer = setTimeout(() => {
        if (this.active) this.scheduleRetry();
      }, STALL_MS);
    });
    el.addEventListener("error", () => {
      // hls.js reports its own errors; this covers native HLS playback.
      if (this.active && !this.hls && el.getAttribute("src")) this.scheduleRetry();
    });
    el.addEventListener("ended", () => {
      if (this.active) this.scheduleRetry();
    });
    el.addEventListener("pause", () => {
      // Paused by the system (e.g. headphones unplugged): treat as stop.
      if (!this.active || el.ended) return;
      if (performance.now() - this.lastInternalPause < 1500) return;
      if (usePlayerStore.getState().status !== "playing") return;
      this.stop("idle");
      setPlayerStatus("paused");
    });
  }

  private updateMediaSession() {
    if (!("mediaSession" in navigator)) return;
    const p = usePlayerStore.getState();
    if (p.track?.kind !== "live") return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: this.mediaTitle, artist: p.track.sourceName });
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", () => usePlayerStore.getState().stop());
      navigator.mediaSession.setActionHandler("stop", () => usePlayerStore.getState().stop());
    } catch {
      /* not supported */
    }
  }

  /* ------------------------- analyser health (WebKit) ------------------------- */

  private startHealthChecks(analyser: AnalyserNode) {
    clearInterval(this.healthTimer);
    this.health = initialAnalyserHealth();
    if (this.freq.length !== analyser.frequencyBinCount) this.freq = new Uint8Array(analyser.frequencyBinCount);
    const el = getAudioElement();
    this.healthTimer = setInterval(() => {
      analyser.getByteFrequencyData(this.freq);
      const prev = this.health.verdict;
      this.health = stepAnalyserHealth(this.health, {
        now: performance.now(),
        mediaTime: el.currentTime,
        paused: el.paused,
        allZero: isAllZero(this.freq),
      });
      const verdict = this.health.verdict;
      if (verdict === prev) return;
      if (verdict === "works") {
        analyserProven = true;
        clearInterval(this.healthTimer);
        this.closeLevelStream();
        setLive({ analyserWorks: true });
      } else if (verdict === "broken") {
        setLive({ analyserWorks: false });
        this.openLevelStream();
      }
    }, HEALTH_INTERVAL_MS);
  }

  /* ------------------------- server-side level stream ------------------------- */

  private openLevelStream() {
    const url = this.session?.levelUrl;
    if (this.levelSource || !url || typeof EventSource === "undefined") return;
    const es = new EventSource(url);
    this.levelSource = es;
    es.addEventListener("level", (e) => {
      if (this.levelSource !== es) return;
      try {
        const d = JSON.parse((e as MessageEvent<string>).data) as { level?: unknown };
        const level = typeof d.level === "number" && Number.isFinite(d.level) ? Math.max(0, Math.min(100, d.level)) : 0;
        setLive({ level });
      } catch {
        /* ignore malformed events */
      }
    });
  }

  private closeLevelStream() {
    this.levelSource?.close();
    this.levelSource = null;
  }

  /* --------------------------------- teardown --------------------------------- */

  private teardown() {
    clearTimeout(this.retryTimer);
    clearTimeout(this.expiryTimer);
    clearTimeout(this.stallTimer);
    clearTimeout(this.stableTimer);
    clearInterval(this.healthTimer);
    this.closeLevelStream();
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    const el = audioEl;
    if (el) {
      this.lastInternalPause = performance.now();
      el.pause();
      if (el.getAttribute("src") || el.currentSrc) {
        el.removeAttribute("src");
        try {
          el.load();
        } catch {
          /* ignore */
        }
      }
    }
    if (this.session) {
      releaseSession(this.session.id);
      this.session = null;
    }
    if ("mediaSession" in navigator) {
      try {
        if (usePlayerStore.getState().track?.kind !== "recording") navigator.mediaSession.metadata = null;
      } catch {
        /* ignore */
      }
    }
  }
}

const controller = new LiveController();

/** Stop everything because the page is going away or into the background. */
function stopForBackground() {
  const player = usePlayerStore.getState();
  const liveTrack = player.track?.kind === "live";
  if (controller.active) controller.stop("idle");
  if (liveTrack) player.stop();
  if (audioCtx && audioCtx.state === "running") void audioCtx.suspend().catch(() => undefined);
}

export function LiveEngine() {
  const queryClient = useQueryClient();
  const { t } = useTranslation("live");

  useEffect(() => {
    controller.queryClient = queryClient;
  }, [queryClient]);

  useEffect(() => {
    controller.mediaTitle = t("title");
  }, [t]);

  // React to the global player. Zustand notifies synchronously, so this runs
  // inside the user's tap and keeps the browser's user-activation.
  useEffect(() => {
    const unsubscribe = usePlayerStore.subscribe((s, prev) => {
      if (s.muted !== prev.muted) controller.applyMuted();
      if (selfUpdate) return;
      const track = s.track;
      if (track?.kind === "live") {
        if (s.status === "loading") {
          if (!controller.active || controller.sourceId !== track.sourceId || track !== prev.track) {
            controller.start(track.sourceId);
          }
        } else if (s.status === "paused" || s.status === "idle" || s.status === "error") {
          if (controller.active) controller.stop("idle");
        }
      } else if (controller.active) {
        controller.stop("idle");
      } else if (!track) {
        const live = useLiveStore.getState();
        if (live.status === "error" || live.status === "ended") live.set({ status: "idle", reason: undefined });
      }
    });
    return () => {
      unsubscribe();
      if (controller.active) controller.stop("idle");
    };
  }, []);

  // No background or lock-screen playback.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") stopForBackground();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", stopForBackground);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", stopForBackground);
    };
  }, []);

  return null;
}
