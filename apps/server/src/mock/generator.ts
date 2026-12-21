/**
 * Deterministic detection history for the mock BirdNET-Go upstream.
 *
 * Each station-local day is generated from a PRNG seeded with (seed, date),
 * so any day can be rebuilt on demand and ids are stable across restarts:
 * id = dayIndex * 10_000 + sequence (chronological within the day).
 * Live detections created by the SSE simulator use ids above LIVE_ID_BASE.
 */
import { SPECIES, type MockSpecies } from "./species.js";

export const TZ = "Europe/Oslo";
export const ID_DAY_FACTOR = 10_000;

/* --------------------------------- PRNG --------------------------------- */

export function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32: small, fast, deterministic. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function poisson(mean: number, r: () => number): number {
  if (mean <= 0) return 0;
  if (mean > 40) {
    // Normal approximation (Box-Muller).
    const u = Math.max(r(), 1e-12);
    const v = r();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return Math.max(0, Math.round(mean + Math.sqrt(mean) * z));
  }
  const l = Math.exp(-mean);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= r();
  } while (p > l);
  return k - 1;
}

/* ------------------------------ Time helpers ------------------------------ */

const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

const offsetCache = new Map<number, number>();
/** UTC offset in minutes of the station zone at an instant. Oslo changes offset on whole UTC hours. */
export function offsetMinutes(epochMs: number): number {
  const bucket = Math.floor(epochMs / 3_600_000);
  const hit = offsetCache.get(bucket);
  if (hit !== undefined) return hit;
  const at = bucket * 3_600_000;
  const parts = fmt.formatToParts(new Date(at));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0");
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  const off = Math.round((asUtc - at) / 60_000);
  offsetCache.set(bucket, off);
  return off;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

export interface LocalParts {
  date: string;
  time: string;
  hour: number;
  offset: number;
}

export function localParts(epochMs: number): LocalParts {
  const off = offsetMinutes(epochMs);
  const d = new Date(epochMs + off * 60_000);
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`,
    hour: d.getUTCHours(),
    offset: off,
  };
}

/** RFC3339 with the station offset, like Go's time.Format(time.RFC3339) in the station zone. */
export function rfc3339(epochMs: number, fractional = false): string {
  const p = localParts(epochMs);
  const sign = p.offset >= 0 ? "+" : "-";
  const abs = Math.abs(p.offset);
  const frac = fractional ? `.${pad(epochMs % 1000, 3)}000000` : "";
  return `${p.date}T${p.time}${frac}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** Wall-clock time in the station zone to an instant; earliest instant if ambiguous; null in a DST gap. */
export function wallToEpoch(dateKey: string, h: number, mi: number, s: number): number | null {
  const [y, mo, d] = dateKey.split("-").map(Number) as [number, number, number];
  const naive = Date.UTC(y, mo - 1, d, h, mi, s);
  const offs = new Set([offsetMinutes(naive - 3 * 3_600_000), offsetMinutes(naive + 3 * 3_600_000)]);
  const cands = [...offs].map((o) => naive - o * 60_000).filter((c) => offsetMinutes(c) * 60_000 === naive - c);
  return cands.length ? Math.min(...cands) : null;
}

export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

export function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function dayOfYear(key: string): number {
  return daysBetween(`${key.slice(0, 4)}-01-01`, key) + 1;
}

/** Approximate sunrise/sunset (local hours) for south-eastern Norway (~60°N). */
export function sunHours(key: string): { sunrise: number; sunset: number } {
  const c = Math.cos((2 * Math.PI * (dayOfYear(key) - 172)) / 365.25);
  // Local standard/summer time is folded in roughly: summer clock is +1h.
  return { sunrise: 6.6 - 2.8 * c, sunset: 18.3 + 4.3 * c };
}

/* ------------------------------ Detections ------------------------------ */

export interface MockDetection {
  id: number;
  sci: string;
  epochMs: number;
  date: string;
  time: string;
  confidence: number;
  verified: "correct" | "false_positive" | "unverified";
  locked: boolean;
  hasClip: boolean;
  spectrogramOnly: boolean;
  /** Audio file removed by retention cleanup; the database row (and clip name) remain. */
  clipDeleted?: boolean;
  comment?: string;
  live?: boolean;
}

function hourWeights(sp: MockSpecies, key: string): number[] {
  const { sunrise, sunset } = sunHours(key);
  const w = new Array<number>(24).fill(0);
  for (let h = 0; h < 24; h++) {
    const mid = h + 0.5;
    const daylight = mid > sunrise && mid < sunset ? 1 : 0;
    const g = (center: number, width: number) => Math.exp(-((mid - center) ** 2) / (2 * width * width));
    switch (sp.profile) {
      case "dawn":
        w[h] = 3 * g(sunrise + 1, 1.3) + 0.8 * g(sunset - 1, 1.5) + 0.35 * daylight + 0.01;
        break;
      case "day":
        w[h] = 1.2 * g(sunrise + 2.5, 2.5) + 0.6 * daylight + 0.3 * g(sunset - 2, 2) + 0.005;
        break;
      case "night":
        w[h] = mid < sunrise - 0.5 || mid > sunset + 0.5 ? 1 : 0.03;
        break;
      case "random":
        w[h] = h >= 7 && h <= 22 ? 1 : 0.1;
        break;
    }
  }
  return w;
}

function pickWeighted(weights: number[], r: () => number): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let x = r() * total;
  for (let i = 0; i < weights.length; i++) {
    x -= weights[i]!;
    if (x <= 0) return i;
  }
  return weights.length - 1;
}

const COMMENTS = [
  "Heard it clearly from the kitchen window.",
  "Probably the neighbour's feeder visitor.",
  "Checked spectrogram - looks right.",
];

export interface GeneratorOptions {
  seed: number;
  historyDays: number;
  /** Instant the mock "started"; today's generated detections end here. */
  startedAt: number;
}

export class DetectionGenerator {
  readonly today: string;
  readonly firstDay: string;
  private dayCache = new Map<string, MockDetection[]>();

  constructor(private readonly opts: GeneratorOptions) {
    this.today = localParts(opts.startedAt).date;
    this.firstDay = addDays(this.today, -opts.historyDays);
  }

  get seed() {
    return this.opts.seed;
  }

  dayIndex(key: string): number {
    return daysBetween(this.firstDay, key) + 1;
  }

  dayFromIndex(index: number): string {
    return addDays(this.firstDay, index - 1);
  }

  /** Expected detections for a species on a day (before Poisson noise). */
  expected(sp: MockSpecies, key: string): number {
    const month = Number(key.slice(5, 7)) - 1;
    const daysAgo = daysBetween(key, this.today);
    if (sp.firstSeenDaysAgo !== undefined && daysAgo > sp.firstSeenDaysAgo) return 0;
    return sp.abundance * (sp.months[month] ?? 0);
  }

  /** Generated (non-live) detections of a station-local day, chronological. */
  generatedDay(key: string): MockDetection[] {
    if (key < this.firstDay || key > this.today) return [];
    const hit = this.dayCache.get(key);
    if (hit) return hit;
    const r = rng(hashString(`${this.opts.seed}:${key}`));
    // Day-level "weather" factor: some quiet days, some lively ones.
    const weather = 0.45 + r() * 1.1;
    const raw: Array<Omit<MockDetection, "id">> = [];
    for (const sp of SPECIES) {
      const present = sp.presence === undefined || r() < sp.presence;
      const mean = present ? this.expected(sp, key) * weather : 0;
      let n = poisson(mean, r);
      if (sp.firstSeenDaysAgo !== undefined && daysBetween(key, this.today) === sp.firstSeenDaysAgo && n === 0) n = 2;
      if (!n) continue;
      const weights = hourWeights(sp, key);
      for (let i = 0; i < n; i++) {
        const h = pickWeighted(weights, r);
        const epoch = wallToEpoch(key, h, Math.floor(r() * 60), Math.floor(r() * 60));
        if (epoch === null) continue; // spring-forward gap
        const lp = localParts(epoch);
        if (lp.date !== key) continue;
        const u = r();
        const confidence = Math.round((sp.sci === "Dog" ? 0.55 + r() * 0.4 : 0.62 + Math.pow(r(), 0.6) * 0.37) * 1000) / 1000;
        const v = r();
        const verified = v < 0.025 ? "false_positive" : v < 0.08 ? "correct" : "unverified";
        raw.push({
          sci: sp.sci,
          epochMs: epoch,
          date: lp.date,
          time: lp.time,
          confidence,
          verified,
          locked: verified === "correct" && r() < 0.3,
          hasClip: u > 0.08,
          spectrogramOnly: u > 0.08 && u < 0.11,
          comment: r() < 0.01 ? COMMENTS[Math.floor(r() * COMMENTS.length)] : undefined,
        });
      }
    }
    raw.sort((a, b) => a.epochMs - b.epochMs || a.sci.localeCompare(b.sci));
    const idx = this.dayIndex(key);
    let list = raw.map((d, i) => ({ ...d, id: idx * ID_DAY_FACTOR + i + 1 }));
    if (key === this.today) list = list.filter((d) => d.epochMs <= this.opts.startedAt);
    if (list.length >= ID_DAY_FACTOR) list = list.slice(0, ID_DAY_FACTOR - 1);
    if (this.dayCache.size > 1000) this.dayCache.delete(this.dayCache.keys().next().value!);
    this.dayCache.set(key, list);
    return list;
  }

  /** Look up a generated detection by id (undefined for ids outside the history). */
  byId(id: number): MockDetection | undefined {
    const dayIdx = Math.floor(id / ID_DAY_FACTOR);
    const seq = id % ID_DAY_FACTOR;
    if (dayIdx < 1 || seq < 1 || dayIdx > this.dayIndex(this.today)) return undefined;
    const key = this.dayFromIndex(dayIdx);
    return this.generatedDay(key)[seq - 1];
  }

  /** Pick a species for a live detection right now (weighted by season and time of day). */
  pickLiveSpecies(r: () => number, now: number): MockSpecies {
    const lp = localParts(now);
    const weights = SPECIES.map((sp) => {
      const base = Math.max(this.expected(sp, lp.date), sp.abundance * 0.02);
      return base * (hourWeights(sp, lp.date)[lp.hour] ?? 0.01) + 0.05;
    });
    return SPECIES[pickWeighted(weights, r)]!;
  }
}
