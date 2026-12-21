import { useLiveStore } from "@/stores/live";

/** Map a dBFS value to 0..100 over a −60…0 dB window. */
export function dbToLevel(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
}

/** RMS level (0..100) of a time-domain frame of floats in −1…1. */
export function rmsLevel(frame: ArrayLike<number>): number {
  if (frame.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < frame.length; i++) {
    const v = frame[i]!;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / frame.length);
  return rms <= 0 ? 0 : dbToLevel(20 * Math.log10(rms));
}

export function createTimeDomainBuffer(analyser: AnalyserNode | null): Float32Array<ArrayBuffer> {
  return new Float32Array(analyser?.fftSize ?? 1024);
}

/**
 * Current sound level 0..100 from REAL data: the analyser's RMS when the
 * analyser works, otherwise the server-side level stream.
 */
export function readLiveLevel(buf: { current: Float32Array<ArrayBuffer> }): number {
  const s = useLiveStore.getState();
  if (s.analyser && s.analyserWorks !== false) {
    if (buf.current.length !== s.analyser.fftSize) buf.current = new Float32Array(s.analyser.fftSize);
    s.analyser.getFloatTimeDomainData(buf.current);
    return rmsLevel(buf.current);
  }
  return s.level;
}
