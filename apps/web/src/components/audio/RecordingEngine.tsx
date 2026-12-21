import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { audioUrl, queryKeys } from "@/api/queries";
import { usePlayerStore } from "@/stores/player";

/**
 * Persistent <audio> element for recorded detections. Mounted once at the app
 * root so playback continues across in-app navigation. Nothing is preloaded
 * until the visitor presses play.
 */
/**
 * An <audio> error does not say why it failed. Ask the gateway: 410 means
 * BirdNET-Go's retention cleanup deleted the clip, so say that and refresh the
 * lists (the gateway now marks it, so its play button disappears).
 */
async function reportFailure(detectionId: string, qc: QueryClient) {
  const { _setStatus } = usePlayerStore.getState();
  _setStatus("error", "audioFailed");
  try {
    const res = await fetch(audioUrl(detectionId), { headers: { range: "bytes=0-0" }, cache: "no-store" });
    void res.body?.cancel();
    const s = usePlayerStore.getState();
    if (res.status !== 410 || s.track?.kind !== "recording" || s.track.detectionId !== detectionId) return;
    s._setStatus("error", "recordingDeleted");
    void qc.invalidateQueries({ queryKey: ["detections"] });
    void qc.invalidateQueries({ queryKey: queryKeys.today });
  } catch {
    /* offline: keep the generic message */
  }
}

export function RecordingEngine() {
  const qc = useQueryClient();
  const ref = useRef<HTMLAudioElement>(null);
  const track = usePlayerStore((s) => s.track);
  const status = usePlayerStore((s) => s.status);
  const muted = usePlayerStore((s) => s.muted);
  const seekRequest = usePlayerStore((s) => s.seekRequest);
  const detectionId = track?.kind === "recording" ? track.detectionId : null;

  // Load a new recording.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!detectionId) {
      el.pause();
      el.removeAttribute("src");
      el.load();
      return;
    }
    el.src = audioUrl(detectionId);
    el.currentTime = 0;
  }, [detectionId]);

  // Play / pause according to store state.
  useEffect(() => {
    const el = ref.current;
    if (!el || !detectionId) return;
    const { _setStatus } = usePlayerStore.getState();
    if (status === "loading") {
      el.play().then(
        () => _setStatus("playing"),
        (err: unknown) => {
          if (err instanceof DOMException && err.name === "AbortError") return;
          // A source that fails to load also fires the element's error event, handled below.
          if (err instanceof DOMException && err.name === "NotSupportedError") return;
          _setStatus("error", "audioFailed");
        },
      );
    } else if (status === "paused" || status === "idle") {
      el.pause();
    }
  }, [status, detectionId]);

  useEffect(() => {
    if (ref.current) ref.current.muted = muted;
  }, [muted]);

  useEffect(() => {
    const el = ref.current;
    if (el && seekRequest && detectionId && Number.isFinite(seekRequest.t)) el.currentTime = seekRequest.t;
  }, [seekRequest, detectionId]);

  // Stop playback when the app is hidden or the screen locks.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        const s = usePlayerStore.getState();
        if (s.track?.kind === "recording" && (s.status === "playing" || s.status === "loading")) s.pause();
      }
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);

  // Lock-screen / media key metadata where supported (playback still stops when hidden).
  useEffect(() => {
    if (!("mediaSession" in navigator) || track?.kind !== "recording") return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.subtitle ?? "",
        artwork: track.imageUrl ? [{ src: track.imageUrl, sizes: "512x512" }] : [],
      });
      navigator.mediaSession.setActionHandler("play", () => usePlayerStore.getState().resume());
      navigator.mediaSession.setActionHandler("pause", () => usePlayerStore.getState().pause());
      navigator.mediaSession.setActionHandler("stop", () => usePlayerStore.getState().stop());
    } catch {
      /* not supported */
    }
  }, [track]);

  return (
    <audio
      ref={ref}
      preload="none"
      className="hidden"
      onTimeUpdate={(e) => usePlayerStore.getState()._setTime(e.currentTarget.currentTime, e.currentTarget.duration)}
      onLoadedMetadata={(e) => usePlayerStore.getState()._setTime(e.currentTarget.currentTime, e.currentTarget.duration)}
      onPlaying={() => usePlayerStore.getState()._setStatus("playing")}
      onWaiting={() => {
        const s = usePlayerStore.getState();
        if (s.status === "playing") s._setStatus("loading");
      }}
      onEnded={() => {
        const s = usePlayerStore.getState();
        s._setStatus("paused");
        s._setTime(0);
      }}
      onError={() => {
        const s = usePlayerStore.getState();
        if (s.track?.kind === "recording") void reportFailure(s.track.detectionId, qc);
      }}
    />
  );
}
