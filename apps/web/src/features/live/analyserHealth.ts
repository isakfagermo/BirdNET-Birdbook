/**
 * Detects the WebKit issue where a MediaElementAudioSourceNode delivers only
 * silence to the analyser (all-zero FFT frames) even though the audio element
 * is playing. Pure and time-injected so it can be unit tested.
 *
 * Rules:
 * - Only time during which `currentTime` actually advances counts. Buffering,
 *   pauses and stalls never count towards a verdict.
 * - More than `thresholdMs` of continuous all-zero frames while playing → "broken".
 * - Any frame with real data → "works" (also recovers from an earlier "broken",
 *   e.g. if the stream merely started in digital silence).
 */
export type AnalyserVerdict = "unknown" | "works" | "broken";

export interface AnalyserHealthState {
  verdict: AnalyserVerdict;
  /** Accumulated milliseconds of all-zero frames while playback advanced. */
  zeroMs: number;
  lastNow: number | null;
  lastMediaTime: number | null;
}

export interface AnalyserSample {
  /** Wall-clock timestamp in ms (performance.now()). */
  now: number;
  /** audio.currentTime in seconds. */
  mediaTime: number;
  paused: boolean;
  /** True when every frequency bin is zero. */
  allZero: boolean;
}

export const ZERO_FFT_THRESHOLD_MS = 2000;

export function initialAnalyserHealth(): AnalyserHealthState {
  return { verdict: "unknown", zeroMs: 0, lastNow: null, lastMediaTime: null };
}

export function stepAnalyserHealth(
  state: AnalyserHealthState,
  sample: AnalyserSample,
  thresholdMs = ZERO_FFT_THRESHOLD_MS,
): AnalyserHealthState {
  const advanced =
    !sample.paused && state.lastMediaTime !== null && sample.mediaTime > state.lastMediaTime + 1e-3;
  const dt = state.lastNow === null ? 0 : Math.max(0, Math.min(1000, sample.now - state.lastNow));
  const next: AnalyserHealthState = { ...state, lastNow: sample.now, lastMediaTime: sample.mediaTime };

  if (!sample.allZero) {
    // Real data can only come from a working analyser.
    next.zeroMs = 0;
    next.verdict = "works";
    return next;
  }
  if (!advanced) return next;
  next.zeroMs = state.zeroMs + dt;
  if (next.zeroMs > thresholdMs) next.verdict = "broken";
  return next;
}

/** True when every value in the frame is zero. */
export function isAllZero(frame: ArrayLike<number>): boolean {
  for (let i = 0; i < frame.length; i++) if (frame[i] !== 0) return false;
  return true;
}
