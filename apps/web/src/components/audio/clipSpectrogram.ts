/**
 * Offline spectrogram of a short recording, computed on the device from the
 * decoded audio. Tuned to make bird calls stand out: each frequency band's
 * background noise level is subtracted before scaling, so steady noise (wind,
 * traffic, hum) fades to black and calls appear as bright marks.
 */

export interface ClipSpectrogram {
  /** Number of time columns. */
  columns: number;
  /** Number of frequency rows (row 0 = lowest frequency). */
  rows: number;
  /** columns × rows intensities 0..255, column-major (column c starts at c * rows). */
  data: Uint8Array;
  /** Highest frequency shown, in Hz. */
  maxHz: number;
  /** Clip length in seconds. */
  duration: number;
}

export interface SpectrogramOptions {
  fftSize?: number;
  columns?: number;
  rows?: number;
  maxHz?: number;
}

const fftTables = new Map<number, { rev: Uint32Array; cos: Float32Array; sin: Float32Array; window: Float32Array }>();

function tables(n: number) {
  let t = fftTables.get(n);
  if (t) return t;
  const bits = Math.log2(n);
  if (!Number.isInteger(bits)) throw new Error("fftSize must be a power of two");
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r = (r << 1) | ((i >> b) & 1);
    rev[i] = r;
  }
  const cos = new Float32Array(n / 2);
  const sin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((-2 * Math.PI * i) / n);
    sin[i] = Math.sin((-2 * Math.PI * i) / n);
  }
  const window = new Float32Array(n);
  for (let i = 0; i < n; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)); // Hann
  t = { rev, cos, sin, window };
  fftTables.set(n, t);
  return t;
}

/** In-place iterative radix-2 FFT. */
export function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  const { rev, cos, sin } = tables(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i]!;
    if (j > i) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step]!;
        const wi = sin[k * step]!;
        const a = start + k;
        const b = a + half;
        const xr = re[b]! * wr - im[b]! * wi;
        const xi = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a] = re[a]! + xr;
        im[a] = im[a]! + xi;
      }
    }
  }
}

function percentile(values: Float32Array, p: number): number {
  const sorted = Float32Array.from(values).sort();
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[idx]!;
}

export function computeSpectrogram(samples: Float32Array, sampleRate: number, opts: SpectrogramOptions = {}): ClipSpectrogram {
  const n = opts.fftSize ?? 1024;
  const columns = Math.max(1, opts.columns ?? 360);
  const rows = Math.max(1, opts.rows ?? 72);
  const maxHz = Math.min(opts.maxHz ?? 12_000, sampleRate / 2);
  const { window } = tables(n);
  const binHz = sampleRate / n;
  const maxBin = Math.max(1, Math.min(n / 2 - 1, Math.floor(maxHz / binHz)));

  // dB magnitude per (column, row); each row takes the loudest FFT bin it covers.
  const db = new Float32Array(columns * rows);
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  const span = Math.max(0, samples.length - n);
  for (let c = 0; c < columns; c++) {
    const offset = columns === 1 ? 0 : Math.round((c / (columns - 1)) * span);
    for (let i = 0; i < n; i++) {
      re[i] = (samples[offset + i] ?? 0) * window[i]!;
      im[i] = 0;
    }
    fft(re, im);
    for (let r = 0; r < rows; r++) {
      const b0 = 1 + Math.floor((r / rows) * maxBin);
      const b1 = Math.max(b0, Math.floor(((r + 1) / rows) * maxBin));
      let peak = 0;
      for (let b = b0; b <= b1; b++) {
        const m = re[b]! * re[b]! + im[b]! * im[b]!;
        if (m > peak) peak = m;
      }
      db[c * rows + r] = 10 * Math.log10(peak + 1e-12);
    }
  }

  // Subtract each band's background level (its 30th percentile over time).
  const band = new Float32Array(columns);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) band[c] = db[c * rows + r]!;
    const floor = percentile(band, 0.3);
    for (let c = 0; c < columns; c++) db[c * rows + r] = Math.max(0, db[c * rows + r]! - floor);
  }

  // Scale so the loudest calls reach full brightness; 18 dB above the floor at least.
  const top = Math.max(18, percentile(db, 0.995));
  const data = new Uint8Array(columns * rows);
  for (let i = 0; i < db.length; i++) {
    const v = Math.min(1, db[i]! / top);
    data[i] = Math.round(Math.pow(v, 0.85) * 255);
  }
  return { columns, rows, data, maxHz, duration: samples.length / sampleRate };
}

/* ------------------------------ Loading/cache ------------------------------ */

const MAX_BYTES = 20 * 1024 * 1024;
const cache = new Map<string, Promise<ClipSpectrogram>>();

type OfflineCtor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;

async function decode(buffer: ArrayBuffer): Promise<AudioBuffer> {
  const w = window as unknown as { OfflineAudioContext?: OfflineCtor; webkitOfflineAudioContext?: OfflineCtor };
  const Ctor = w.OfflineAudioContext ?? w.webkitOfflineAudioContext;
  if (!Ctor) throw new Error("Web Audio unavailable");
  const ctx = new Ctor(1, 2, 44_100);
  return new Promise<AudioBuffer>((resolve, reject) => {
    // Callback form as well as the promise, for older WebKit.
    const p = ctx.decodeAudioData(buffer, resolve, reject) as Promise<AudioBuffer> | undefined;
    p?.then(resolve, reject);
  });
}

/** Fetches, decodes and analyses a recording once; later calls reuse the result. */
export function loadClipSpectrogram(url: string, opts?: SpectrogramOptions): Promise<ClipSpectrogram> {
  const key = `${url}|${opts?.columns ?? ""}|${opts?.rows ?? ""}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const p = (async () => {
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) throw new Error(`audio ${res.status}`);
    const len = Number(res.headers.get("content-length") ?? "0");
    if (len > MAX_BYTES) throw new Error("audio too large");
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) throw new Error("audio too large");
    const audio = await decode(buf);
    return computeSpectrogram(audio.getChannelData(0), audio.sampleRate, opts);
  })();
  cache.set(key, p);
  p.catch(() => cache.delete(key));
  // Keep only the most recent clips.
  while (cache.size > 12) cache.delete(cache.keys().next().value!);
  return p;
}
