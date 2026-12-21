import { create } from "zustand";

/**
 * Live listening state shared between the persistent LiveEngine (which owns
 * the media element, hls.js and the Web Audio graph) and the Live page UI.
 */
export type LiveStatus = "idle" | "connecting" | "live" | "reconnecting" | "error" | "ended";

interface LiveState {
  status: LiveStatus;
  /** Why the last session ended or failed (translation key suffix). */
  reason?: "sessionEnded" | "retryFailed" | "disabled" | "quiet-hours" | "upstream" | "capacity";
  analyser: AnalyserNode | null;
  /** True when the analyser produces real data (false on browsers with the WebKit zero-FFT issue). */
  analyserWorks: boolean | null;
  /** 0..100 level from the server-side level stream (fallback visualisation). */
  level: number;
  sampleRate: number;
  sessionExpiresAt: string | null;
  set(partial: Partial<Omit<LiveState, "set">>): void;
}

export const useLiveStore = create<LiveState>((set) => ({
  status: "idle",
  analyser: null,
  analyserWorks: null,
  level: 0,
  sampleRate: 48000,
  sessionExpiresAt: null,
  set: (partial) => set(partial),
}));
