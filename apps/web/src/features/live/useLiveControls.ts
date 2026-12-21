import { useCallback, useMemo, useState } from "react";
import type { LiveSource } from "@companion/shared";
import { useConfig } from "@/app/config";
import { useLiveSourcesQuery } from "@/api/queries";
import { unlockLiveAudio } from "@/components/audio/LiveEngine";
import { usePlayerStore } from "@/stores/player";
import { useLiveStore } from "@/stores/live";

const SOURCE_STORAGE_KEY = "companion.liveSource";

function readStoredSource(): string | null {
  try {
    return localStorage.getItem(SOURCE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeSource(id: string) {
  try {
    localStorage.setItem(SOURCE_STORAGE_KEY, id);
  } catch {
    /* private mode */
  }
}

/** Pick the remembered source when it still exists, otherwise the first one. */
export function pickSource(sources: LiveSource[], preferred: string | null): LiveSource | undefined {
  return sources.find((s) => s.id === preferred) ?? sources[0];
}

/**
 * Start/stop helpers for live listening, shared by the Live page and the Home
 * card. Talks only to stores (no hls.js import) so it stays cheap to use.
 */
export function useLiveControls() {
  const config = useConfig();
  const enabled = config.features.liveAudio;
  const sourcesQuery = useLiveSourcesQuery(enabled);
  const sources = useMemo(() => sourcesQuery.data?.sources ?? [], [sourcesQuery.data]);
  const [preferred, setPreferred] = useState<string | null>(readStoredSource);

  const track = usePlayerStore((s) => s.track);
  const status = usePlayerStore((s) => s.status);
  const liveStatus = useLiveStore((s) => s.status);
  const reason = useLiveStore((s) => s.reason);

  const liveTrack = track?.kind === "live" ? track : null;
  const selected = pickSource(sources, liveTrack?.sourceId ?? preferred);
  const isActive = !!liveTrack && (status === "playing" || status === "loading");
  const isLoading = isActive && (status === "loading" || liveStatus === "connecting" || liveStatus === "reconnecting");
  // While this visitor is already listening, their own session may be what fills
  // the capacity, so never hide the controls from an active listener.
  const available = enabled && sources.length > 0 && (sourcesQuery.data?.available === true || isActive);
  const unavailableReason: "disabled" | "quiet-hours" | "upstream" | "capacity" | undefined = !enabled
    ? "disabled"
    : isActive || !sourcesQuery.data || available
      ? undefined
      : (sourcesQuery.data.reason ?? "upstream");

  /** Must be called directly from a click/tap handler. */
  const start = useCallback(
    (sourceId?: string) => {
      const src = pickSource(sources, sourceId ?? selected?.id ?? null);
      if (!enabled || !src) return;
      unlockLiveAudio();
      usePlayerStore.getState().playLive({ sourceId: src.id, sourceName: src.name });
    },
    [enabled, sources, selected?.id],
  );

  const stop = useCallback(() => {
    const p = usePlayerStore.getState();
    if (p.track?.kind === "live") p.stop();
  }, []);

  const toggle = useCallback(() => {
    if (isActive) stop();
    else start();
  }, [isActive, start, stop]);

  const selectSource = useCallback(
    (id: string) => {
      storeSource(id);
      setPreferred(id);
      // Switch immediately if already listening (this runs inside the user's change event).
      if (isActive && liveTrack?.sourceId !== id) start(id);
    },
    [isActive, liveTrack?.sourceId, start],
  );

  return {
    enabled,
    sourcesQuery,
    sources,
    selected,
    available,
    unavailableReason,
    isActive,
    isLoading,
    liveStatus,
    reason,
    start,
    stop,
    toggle,
    selectSource,
  };
}
