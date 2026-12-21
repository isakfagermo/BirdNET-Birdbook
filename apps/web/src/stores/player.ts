import { create } from "zustand";

/**
 * Global playback state. Exactly one thing plays at a time: either a recorded
 * detection or the live garden stream. The actual media elements live in
 * persistent engine components mounted at the app root, so playback survives
 * in-app navigation.
 */
export interface RecordingTrack {
  kind: "recording";
  detectionId: string;
  speciesId: string;
  title: string;
  subtitle?: string;
  imageUrl?: string;
}

export interface LiveTrack {
  kind: "live";
  sourceId: string;
  sourceName: string;
}

export type Track = RecordingTrack | LiveTrack;

export type PlaybackStatus = "idle" | "loading" | "playing" | "paused" | "error";

interface PlayerState {
  track: Track | null;
  status: PlaybackStatus;
  error?: string;
  currentTime: number;
  duration: number;
  muted: boolean;
  /** Incremented to ask the engine to seek. */
  seekRequest: { t: number; n: number } | null;
  playRecording(track: Omit<RecordingTrack, "kind">): void;
  playLive(track: Omit<LiveTrack, "kind">): void;
  toggle(): void;
  pause(): void;
  resume(): void;
  stop(): void;
  seek(t: number): void;
  setMuted(m: boolean): void;
  /* Engine callbacks */
  _setStatus(status: PlaybackStatus, error?: string): void;
  _setTime(currentTime: number, duration?: number): void;
}

export const usePlayerStore = create<PlayerState>((set, get) => ({
  track: null,
  status: "idle",
  currentTime: 0,
  duration: 0,
  muted: false,
  seekRequest: null,
  playRecording: (t) => {
    const cur = get().track;
    if (cur?.kind === "recording" && cur.detectionId === t.detectionId) {
      get().toggle();
      return;
    }
    set({ track: { kind: "recording", ...t }, status: "loading", currentTime: 0, duration: 0, error: undefined });
  },
  playLive: (t) => {
    set({ track: { kind: "live", ...t }, status: "loading", currentTime: 0, duration: 0, error: undefined });
  },
  toggle: () => {
    const s = get().status;
    if (s === "playing" || s === "loading") get().pause();
    else get().resume();
  },
  pause: () => {
    if (get().track) set({ status: "paused" });
  },
  resume: () => {
    if (get().track) set({ status: "loading", error: undefined });
  },
  stop: () => set({ track: null, status: "idle", currentTime: 0, duration: 0, error: undefined }),
  seek: (t) => set((s) => ({ seekRequest: { t, n: (s.seekRequest?.n ?? 0) + 1 }, currentTime: t })),
  setMuted: (muted) => set({ muted }),
  _setStatus: (status, error) => set({ status, error }),
  _setTime: (currentTime, duration) =>
    set((s) => ({ currentTime, duration: duration !== undefined && Number.isFinite(duration) ? duration : s.duration })),
}));

export function isPlayingRecording(state: Pick<PlayerState, "track" | "status">, detectionId: string | undefined) {
  return (
    !!detectionId &&
    state.track?.kind === "recording" &&
    state.track.detectionId === detectionId &&
    (state.status === "playing" || state.status === "loading")
  );
}

/** True while any audio is actively playing (used to defer app updates). */
export function isAudioActive(): boolean {
  const s = usePlayerStore.getState();
  return s.track !== null && (s.status === "playing" || s.status === "loading");
}
