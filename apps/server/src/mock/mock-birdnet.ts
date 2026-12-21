/**
 * Mock BirdNET-Go upstream for local development and tests.
 *
 *   pnpm --filter @companion/server mock          (MOCK_PORT default 8081, MOCK_HOST default 127.0.0.1, MOCK_LOG=1)
 *   pnpm --filter @companion/server mock:prepare  (optional: real AAC for live audio)
 *
 * Implements exactly the /api/v2 routes the gateway calls (see `paths` in
 * src/upstream/client.ts), with response shapes taken from BirdNET-Go's
 * source. History is generated deterministically (~400 days, Europe/Oslo),
 * new detections arrive over SSE every 20–40 s and are persisted so REST
 * finds them. Like the real thing, the mock leaks things a public gateway
 * must strip (coordinates, source ids, comments, clip names), so the
 * gateway's filtering can be tested.
 *
 * Any request to an upstream route the gateway must never call (settings,
 * system, control, ...) is recorded in `forbiddenHits`.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import {
  addDays,
  daysBetween,
  DetectionGenerator,
  hashString,
  ID_DAY_FACTOR,
  isRealDate,
  localParts,
  rfc3339,
  rng,
  sunHours,
  type MockDetection,
} from "./generator.js";
import {
  fmp4Init,
  fmp4Segment,
  parseAdts,
  spectrogramPng,
  speciesImagePng,
  synthBirdsong,
  wavFromPcm,
  type AacTrack,
} from "./media.js";
import { DEFAULT_HLS_DIR, FRAMES_PER_SEGMENT, prepareAudio } from "./prepare-audio.js";
import { DICTIONARY_ONLY, SPECIES, SPECIES_BY_SCI, stationCommonName, type MockSpecies } from "./species.js";

export interface MockOptions {
  seed?: number;
  historyDays?: number;
  /** Emit live detections automatically. false = only via emitDetection(). */
  autoEmit?: boolean | { minMs: number; maxMs: number };
  heartbeatMs?: number;
  levelIntervalMs?: number;
  /** Seconds in Retry-After for a species image's first (cold-cache) request. */
  imageRetryAfterSeconds?: number;
  /** Mimic BirdNET-Go's cold image cache (first request per species answers 503). */
  coldImages?: boolean;
  /** Live detections answer 503 on /audio for this long after creation (clip still encoding). */
  clipDelayMs?: number;
  /** ADTS bytes for live audio, "auto" to load/prepare mock-data/hls/source.aac, or null for none. */
  hlsAudio?: Buffer | "auto" | null;
  /** SSE connections per minute per peer for /detections/stream (0 = unlimited). */
  sseConnectsPerMinute?: number;
  log?: boolean;
  /** Listen address (default 127.0.0.1; use 0.0.0.0 to reach the mock from a container). */
  host?: string;
}

export interface RequestRecord {
  method: string;
  path: string;
  query: string;
  at: number;
}

export interface MockBirdnet {
  server: Server;
  port: number;
  url: string;
  requests: RequestRecord[];
  forbiddenHits: string[];
  /** Decoded scientific names requested from /media/image/. */
  imageRequests: string[];
  csrfToken: string;
  station: { latitude: number; longitude: number; sourceId: string };
  generator: DetectionGenerator;
  liveAudioAvailable: boolean;
  /** Persist a new detection and broadcast it on the SSE stream. */
  emitDetection(opts?: { sci?: string; comment?: string; withClip?: boolean; confidence?: number }): MockDetection;
  /** Simulate BirdNET-Go's retention cleanup deleting a detection's audio file. */
  deleteClip(id: number): void;
  /** Broadcast a `pending` snapshot. */
  emitPending(entries: Array<{ sci: string; status: "active" | "approved" | "rejected" }>): void;
  /** Upstream HLS tokens currently issued (tests assert they never reach visitors). */
  hlsTokens(): string[];
  sseClientCount(): number;
  close(): Promise<void>;
}

const STATION = { latitude: 59.9139, longitude: 10.7522, sourceId: "rtsp_d13dfe45" };
const SOURCES = [
  { id: "rtsp_d13dfe45", name: "camera-1", type: "rtsp", label: "rtsp://birdcam:secret@192.168.1.50:554/stream1" },
  { id: "audio_card_1a2b3c4d", name: "audio-source-1", type: "audio_card", label: "Audio Device (hw:1,0)" },
];
const HLS_WINDOW = 6;
const SAMPLES_PER_FRAME = 1024;

class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=UTF-8", "content-length": Buffer.byteLength(text), ...headers });
  res.end(text);
}

function sendError(res: ServerResponse, status: number, message: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  sendJson(
    res,
    status,
    { error: message, message, code: status, correlation_id: randomBytes(4).toString("hex"), ...extra },
    headers,
  );
}

function parseCookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

async function readBody(req: IncomingMessage, max = 1024 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    total += (c as Buffer).length;
    if (total > max) throw new HttpError(413, "Request body too large");
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

interface Agg {
  count: number;
  hourly: number[];
  maxConf: number;
  sumConf: number;
  first: number;
  last: number;
}

export async function startMockBirdnet(port = 0, opts: MockOptions = {}): Promise<MockBirdnet> {
  const log = opts.log ? (...a: unknown[]) => console.log("[mock-birdnet]", ...a) : () => undefined;
  const startedAt = Date.now();
  const gen = new DetectionGenerator({ seed: opts.seed ?? 42, historyDays: opts.historyDays ?? 400, startedAt });
  const csrfToken = randomBytes(24).toString("base64url");
  const requests: RequestRecord[] = [];
  const forbiddenHits: string[] = [];
  const imageRequests: string[] = [];
  const warmImages = new Set<string>();
  const heartbeatMs = opts.heartbeatMs ?? 15_000;
  const levelIntervalMs = opts.levelIntervalMs ?? 100;
  const clipDelayMs = opts.clipDelayMs ?? 3000;
  const timers = new Set<NodeJS.Timeout>();

  /* ------------------------------ Detection store ------------------------------ */

  const live = new Map<number, MockDetection & { createdAt: number }>();
  const liveByDate = new Map<string, MockDetection[]>();
  let nextLiveId = (gen.dayIndex(gen.today) + 2) * ID_DAY_FACTOR + 1;
  const liveRandom = rng(hashString(`live:${gen.seed}:${startedAt}`));

  const lastDay = () => {
    let max = gen.today;
    for (const k of liveByDate.keys()) if (k > max) max = k;
    return max;
  };

  function detectionsOn(key: string): MockDetection[] {
    const g = gen.generatedDay(key);
    const l = liveByDate.get(key);
    return l?.length ? [...g, ...l] : g;
  }

  function findDetection(id: number): (MockDetection & { createdAt?: number }) | undefined {
    return live.get(id) ?? gen.byId(id);
  }

  const aggCache = new Map<string, { liveCount: number; agg: Map<string, Agg> }>();
  function dayAgg(key: string): Map<string, Agg> {
    const liveCount = liveByDate.get(key)?.length ?? 0;
    const hit = aggCache.get(key);
    if (hit && hit.liveCount === liveCount) return hit.agg;
    const agg = new Map<string, Agg>();
    for (const d of detectionsOn(key)) {
      if (d.verified === "false_positive") continue; // excluded from all analytics, like BirdNET-Go
      let a = agg.get(d.sci);
      if (!a) {
        a = { count: 0, hourly: new Array<number>(24).fill(0), maxConf: 0, sumConf: 0, first: d.epochMs, last: d.epochMs };
        agg.set(d.sci, a);
      }
      a.count++;
      a.hourly[Number(d.time.slice(0, 2))]!++;
      a.maxConf = Math.max(a.maxConf, d.confidence);
      a.sumConf += d.confidence;
      a.first = Math.min(a.first, d.epochMs);
      a.last = Math.max(a.last, d.epochMs);
    }
    aggCache.set(key, { liveCount, agg });
    return agg;
  }

  function* daysIn(from: string, to: string): Generator<string> {
    const start = from < gen.firstDay ? gen.firstDay : from;
    const end = to > lastDay() ? lastDay() : to;
    for (let k = start; k <= end; k = addDays(k, 1)) yield k;
  }

  function rangeAgg(from: string, to: string, species?: string): Map<string, Agg> {
    const out = new Map<string, Agg>();
    for (const key of daysIn(from, to)) {
      for (const [sci, a] of dayAgg(key)) {
        if (species && sci !== species) continue;
        const o = out.get(sci);
        if (!o) out.set(sci, { ...a, hourly: [...a.hourly] });
        else {
          o.count += a.count;
          a.hourly.forEach((v, i) => (o.hourly[i]! += v));
          o.maxConf = Math.max(o.maxConf, a.maxConf);
          o.sumConf += a.sumConf;
          o.first = Math.min(o.first, a.first);
          o.last = Math.max(o.last, a.last);
        }
      }
    }
    return out;
  }

  /** Lifetime first detection per species (FP excluded). */
  let lifetimeFirstCache: { liveSize: number; map: Map<string, number> } | undefined;
  function lifetimeFirst(): Map<string, number> {
    if (lifetimeFirstCache && lifetimeFirstCache.liveSize === live.size) return lifetimeFirstCache.map;
    const map = new Map<string, number>();
    for (const [sci, a] of rangeAgg(gen.firstDay, lastDay())) map.set(sci, a.first);
    lifetimeFirstCache = { liveSize: live.size, map };
    return map;
  }

  const resolveSpecies = (name: string): string | undefined => {
    if (SPECIES_BY_SCI.has(name)) return name;
    const lower = name.toLowerCase();
    return SPECIES.find((s) => s.nb === lower || s.en.toLowerCase() === lower)?.sci;
  };

  /* ------------------------------ JSON builders ------------------------------ */

  const clipName = (d: MockDetection) => {
    const lp = localParts(d.epochMs);
    return `${d.sci.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_${Math.round(d.confidence * 100)}p_${lp.date.replaceAll("-", "")}T${lp.time.replaceAll(":", "")}Z.wav`;
  };

  function timeOfDay(d: MockDetection): string {
    const { sunrise, sunset } = sunHours(d.date);
    const h = Number(d.time.slice(0, 2)) + Number(d.time.slice(3, 5)) / 60;
    if (Math.abs(h - sunrise) < 0.75) return "sunrise";
    if (Math.abs(h - sunset) < 0.75) return "sunset";
    return h > sunrise && h < sunset ? "day" : "night";
  }

  function tracking(sci: string, epochMs: number) {
    const first = lifetimeFirst().get(sci);
    if (first === undefined) return { isNewSpecies: true, daysSinceFirstSeen: 0 };
    const days = Math.max(0, daysBetween(localParts(first).date, localParts(epochMs).date));
    return { isNewSpecies: days <= 7, daysSinceFirstSeen: days };
  }

  function restDetection(d: MockDetection, o: { weather?: boolean; review?: boolean; recent?: boolean } = {}) {
    const sp = SPECIES_BY_SCI.get(d.sci)!;
    const src = SOURCES[0]!;
    const body: Record<string, unknown> = {
      id: d.id,
      date: d.date,
      time: d.time,
      timestamp: rfc3339(d.epochMs),
      // Present when BirdNET-Go treats the caller as authenticated (no auth provider / subnet bypass).
      source: { id: src.id, type: src.type, displayName: src.label },
      beginTime: rfc3339(d.epochMs - 3000),
      endTime: rfc3339(d.epochMs + 12000),
      speciesCode: sp.code,
      scientificName: d.sci,
      commonName: stationCommonName(sp),
      confidence: d.confidence,
      modelType: "bird",
      clipSampleRate: 48000,
      verified: o.recent ? "unverified" : d.verified,
      locked: o.recent ? false : d.locked,
      timeOfDay: timeOfDay(d),
      ...tracking(d.sci, d.epochMs),
    };
    if (d.hasClip) body.clipName = clipName(d);
    if (d.spectrogramOnly) body.spectrogramOnly = true;
    if (d.comment && !o.recent) {
      body.comments = [{ id: d.id % 997, entry: d.comment, createdAt: rfc3339(d.epochMs + 60_000), updatedAt: rfc3339(d.epochMs + 60_000) }];
    }
    if (o.weather) {
      const month = Number(d.date.slice(5, 7));
      body.weather = {
        weatherIcon: "04d",
        weatherMain: "Clouds",
        description: "overcast clouds",
        temperature: Math.round((8 - 11 * Math.cos(((month - 1.5) / 12) * 2 * Math.PI)) * 10) / 10,
        windSpeed: 2.4,
        humidity: 81,
        units: "metric",
      };
    }
    if (o.review && d.verified !== "unverified") {
      body.firstReviewedAt = rfc3339(d.epochMs + 3_600_000);
      body.lastReviewedAt = rfc3339(d.epochMs + 3_600_000);
      if (d.locked) body.lockedAt = rfc3339(d.epochMs + 3_600_000);
    }
    return body;
  }

  function sseDetection(d: MockDetection) {
    const sp = SPECIES_BY_SCI.get(d.sci)!;
    const enc = encodeURIComponent(d.sci);
    return {
      id: d.id,
      date: d.date,
      time: d.time,
      scientificName: d.sci,
      commonName: stationCommonName(sp),
      ...(sp.code ? { speciesCode: sp.code } : {}),
      confidence: d.confidence,
      latitude: STATION.latitude,
      longitude: STATION.longitude,
      ...(d.hasClip ? { clipName: clipName(d) } : {}),
      source: { id: STATION.sourceId },
      beginTime: rfc3339(d.epochMs - 3000),
      endTime: rfc3339(d.epochMs + 12000),
      locked: false,
      birdImage: {
        url: `/api/v2/media/image/${enc}`,
        scientificName: d.sci,
        licenseName: "CC BY-SA 4.0",
        licenseURL: "https://creativecommons.org/licenses/by-sa/4.0/",
        authorName: "Mock Photographer",
        authorURL: "https://example.org/photographer",
        sourceProvider: "wikimedia",
      },
      timestamp: rfc3339(Date.now(), true),
      eventType: "new_detection",
      ...tracking(d.sci, d.epochMs),
    };
  }

  /* --------------------------------- SSE hub --------------------------------- */

  interface SseClient {
    res: ServerResponse;
    kind: "detections" | "levels";
    peer: string;
  }
  const sseClients = new Set<SseClient>();
  const sseConnects = new Map<string, number[]>();

  function openSse(req: IncomingMessage, res: ServerResponse, kind: SseClient["kind"]): SseClient {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.flushHeaders();
    const client: SseClient = { res, kind, peer: req.socket.remoteAddress ?? "" };
    sseClients.add(client);
    const lifetime = setTimeout(() => res.end(), 30 * 60_000);
    lifetime.unref();
    const cleanup = () => {
      clearTimeout(lifetime);
      sseClients.delete(client);
    };
    req.once("close", cleanup);
    res.once("close", cleanup);
    return client;
  }

  function broadcast(kind: SseClient["kind"], event: string | null, data: unknown) {
    const frame = `${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(data)}\n\n`;
    for (const c of sseClients) if (c.kind === kind && !c.res.writableEnded) c.res.write(frame);
  }

  const every = (ms: number, fn: () => void) => {
    const t = setInterval(fn, ms);
    t.unref();
    timers.add(t);
    return t;
  };

  every(heartbeatMs, () => {
    const clients = [...sseClients].filter((c) => c.kind === "detections").length;
    broadcast("detections", "heartbeat", { timestamp: Math.floor(Date.now() / 1000), clients });
  });

  // Audio levels: smooth random walk with occasional bird-call bursts.
  const levelState = new Map(SOURCES.map((s) => [s.id, 20]));
  every(levelIntervalMs, () => {
    if (![...sseClients].some((c) => c.kind === "levels")) return;
    const levels: Record<string, unknown> = {};
    for (const s of SOURCES) {
      let v = levelState.get(s.id)!;
      v += (liveRandom() - 0.5) * 8 + (22 - v) * 0.08;
      if (liveRandom() < 0.03) v += 30 + liveRandom() * 30;
      v = Math.max(0, Math.min(100, v));
      levelState.set(s.id, v);
      levels[s.id] = { level: Math.round(v), clipping: v >= 98, source: s.id, name: s.name };
    }
    broadcast("levels", null, { type: "audio-level", levels });
  });
  every(10_000, () => {
    for (const c of sseClients) if (c.kind === "levels" && !c.res.writableEnded) c.res.write(`: heartbeat ${Math.floor(Date.now() / 1000)}\n\n`);
  });

  /* ------------------------------ Live detections ------------------------------ */

  function emitDetection(o: { sci?: string; comment?: string; withClip?: boolean; confidence?: number } = {}): MockDetection {
    const now = Date.now();
    const sp = o.sci ? SPECIES_BY_SCI.get(o.sci) : gen.pickLiveSpecies(liveRandom, now);
    if (!sp) throw new Error(`unknown species ${o.sci}`);
    const lp = localParts(now);
    const d: MockDetection & { createdAt: number } = {
      id: nextLiveId++,
      sci: sp.sci,
      epochMs: Math.floor(now / 1000) * 1000,
      date: lp.date,
      time: lp.time,
      confidence: o.confidence ?? Math.round((0.7 + liveRandom() * 0.28) * 1000) / 1000,
      verified: "unverified",
      locked: false,
      hasClip: o.withClip ?? liveRandom() > 0.1,
      spectrogramOnly: false,
      comment: o.comment,
      live: true,
      createdAt: now,
    };
    live.set(d.id, d);
    const list = liveByDate.get(d.date) ?? [];
    list.push(d);
    liveByDate.set(d.date, list);
    broadcast("detections", "detection", sseDetection(d));
    log(`detection ${d.id} ${sp.sci} ${d.confidence}`);
    return d;
  }

  function emitPending(entries: Array<{ sci: string; status: "active" | "approved" | "rejected" }>) {
    const now = Math.floor(Date.now() / 1000);
    broadcast(
      "detections",
      "pending",
      entries.map((e) => {
        const sp = SPECIES_BY_SCI.get(e.sci);
        return {
          species: sp ? stationCommonName(sp) : e.sci,
          scientificName: e.sci,
          thumbnail: `/api/v2/media/image/${encodeURIComponent(e.sci)}`,
          status: e.status,
          firstDetected: now - 4,
          audioCapturedAt: now - 6,
          lastUpdated: now,
          source: "",
          sourceID: STATION.sourceId,
          bestModelID: "birdnet-v2.4",
          hitCount: 3,
          modelContributions: [{ modelID: "birdnet-v2.4", hitCount: 3, maxConfidence: 0.81 }],
        };
      }),
    );
  }

  if (opts.autoEmit !== false) {
    const range = typeof opts.autoEmit === "object" ? opts.autoEmit : { minMs: 20_000, maxMs: 40_000 };
    const schedule = () => {
      const t = setTimeout(
        () => {
          timers.delete(t);
          const sp = gen.pickLiveSpecies(liveRandom, Date.now());
          emitPending([{ sci: sp.sci, status: "active" }]);
          const t2 = setTimeout(() => {
            timers.delete(t2);
            if (liveRandom() < 0.15) {
              emitPending([{ sci: sp.sci, status: "rejected" }]);
            } else {
              emitPending([{ sci: sp.sci, status: "approved" }]);
              emitDetection({ sci: sp.sci });
            }
            const t3 = setTimeout(() => {
              timers.delete(t3);
              emitPending([]);
            }, 2000);
            t3.unref();
            timers.add(t3);
            schedule();
          }, 3000);
          t2.unref();
          timers.add(t2);
        },
        range.minMs + liveRandom() * (range.maxMs - range.minMs),
      );
      t.unref();
      timers.add(t);
    };
    schedule();
  }

  /* --------------------------------- Live audio --------------------------------- */

  let track: AacTrack | null = null;
  if (Buffer.isBuffer(opts.hlsAudio)) {
    track = parseAdts(opts.hlsAudio);
  } else if (opts.hlsAudio === "auto" || opts.hlsAudio === undefined) {
    const file = resolve(DEFAULT_HLS_DIR, "source.aac");
    if (!existsSync(file)) {
      log("no prepared live audio; trying to prepare it now (mock:prepare)");
      const r = prepareAudio();
      if (!r.ok) log(`live audio is unavailable: ${r.reason}`);
    }
    if (existsSync(file)) {
      try {
        track = parseAdts(readFileSync(file));
      } catch (err) {
        log(`live audio is unavailable: ${(err as Error).message}`);
      }
    }
  }
  if (track && Math.floor(track.frames.length / FRAMES_PER_SEGMENT) < 3) track = null;
  const initSegment = track ? fmp4Init(track) : null;
  const segDurationMs = (FRAMES_PER_SEGMENT * SAMPLES_PER_FRAME * 1000) / (track?.sampleRate ?? 48000);

  interface HlsStream {
    sourceId: string;
    token: string;
    epoch: number;
    lastActivity: number;
    sessions: Set<string>;
  }
  const hlsStreams = new Map<string, HlsStream>();
  const hlsByToken = new Map<string, HlsStream>();
  every(5000, () => {
    const now = Date.now();
    for (const s of hlsStreams.values()) {
      if (now - s.lastActivity > 5 * 60_000) {
        hlsStreams.delete(s.sourceId);
        hlsByToken.delete(s.token);
        log(`hls stream ${s.sourceId} expired`);
      }
    }
  });

  const currentSeq = (s: HlsStream) => Math.floor((Date.now() - s.epoch) / segDurationMs);

  function playlist(s: HlsStream): string {
    const last = currentSeq(s);
    const first = Math.max(0, last - HLS_WINDOW + 1);
    const lines = [
      "#EXTM3U",
      "#EXT-X-VERSION:7",
      "#EXT-X-INDEPENDENT-SEGMENTS",
      `#EXT-X-TARGETDURATION:${Math.ceil(segDurationMs / 1000)}`,
      `#EXT-X-MEDIA-SEQUENCE:${first}`,
      '#EXT-X-MAP:URI="init.mp4"',
    ];
    for (let n = first; n <= last; n++) {
      lines.push(`#EXT-X-PROGRAM-DATE-TIME:${new Date(s.epoch + n * segDurationMs).toISOString()}`);
      lines.push(`#EXTINF:${(segDurationMs / 1000).toFixed(6)},`);
      lines.push(`segment${n}.m4s`);
    }
    return lines.join("\n") + "\n";
  }

  function segment(n: number): Buffer {
    const t = track!;
    const frames: Buffer[] = [];
    for (let i = 0; i < FRAMES_PER_SEGMENT; i++) frames.push(t.frames[(n * FRAMES_PER_SEGMENT + i) % t.frames.length]!);
    return fmp4Segment(n + 1, n * FRAMES_PER_SEGMENT * SAMPLES_PER_FRAME, frames);
  }

  function assertCsrf(req: IncomingMessage) {
    const header = req.headers["x-csrf-token"];
    const cookie = parseCookies(req.headers.cookie).csrf;
    if (typeof header !== "string" || !cookie || header !== cookie || header !== csrfToken) {
      throw new HttpError(403, "Invalid CSRF token");
    }
  }

  /* --------------------------------- Media caches --------------------------------- */

  const wavCache = new Map<string, Buffer>();
  const wavFor = (sp: MockSpecies) => {
    let b = wavCache.get(sp.sci);
    if (!b) {
      b = wavFromPcm(synthBirdsong({ seconds: 3, sampleRate: 24000, seed: hashString(sp.sci), pitch: sp.pitch }), 24000);
      wavCache.set(sp.sci, b);
    }
    return b;
  };
  const pngCache = new Map<string, Buffer>();
  const cachedPng = (key: string, make: () => Buffer) => {
    let b = pngCache.get(key);
    if (!b) {
      b = make();
      if (pngCache.size > 300) pngCache.delete(pngCache.keys().next().value!);
      pngCache.set(key, b);
    }
    return b;
  };

  const dictionaries = (() => {
    const en: Record<string, string> = {};
    const nb: Record<string, string> = {};
    for (const s of SPECIES) {
      en[s.sci] = s.en;
      if (s.nb) nb[s.sci] = s.nb;
    }
    for (const s of DICTIONARY_ONLY) {
      en[s.sci] = s.en;
      nb[s.sci] = s.nb;
    }
    const pack = (o: Record<string, string>) => {
      const sorted = Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
      return gzipSync(JSON.stringify(sorted));
    };
    return { en: pack(en), nb: pack(nb), etag: `"${hashString(JSON.stringify([en, nb])).toString(16).padStart(12, "0").slice(0, 12)}"` };
  })();

  /* --------------------------------- Helpers --------------------------------- */

  function dateParam(q: URLSearchParams, name: string, required = false): string | undefined {
    const v = q.get(name);
    if (v === null || v === "") {
      if (required) throw new HttpError(400, `Missing required parameter: ${name}`);
      return undefined;
    }
    if (!isRealDate(v)) throw new HttpError(400, "Invalid date format. Use YYYY-MM-DD");
    return v;
  }

  function rangeParams(q: URLSearchParams, defaults: { start?: () => string; end?: (start: string) => string; startRequired?: boolean }) {
    const start = dateParam(q, "start_date", defaults.startRequired) ?? defaults.start?.() ?? gen.firstDay;
    const end = dateParam(q, "end_date") ?? defaults.end?.(start) ?? lastDay();
    if (start > end) throw new HttpError(400, "`start_date` cannot be after `end_date`");
    return { start, end };
  }

  function sendBinary(req: IncomingMessage, res: ServerResponse, body: Buffer, type: string, extra: Record<string, string> = {}) {
    const etag = `"${hashString(body.subarray(0, 4096).toString("latin1") + body.length).toString(16)}-${body.length.toString(16)}"`;
    const lastModified = new Date(startedAt).toUTCString();
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, { etag, ...extra });
      return res.end();
    }
    const headers: Record<string, string | number> = { "content-type": type, "accept-ranges": "bytes", etag, "last-modified": lastModified, ...extra };
    const range = req.headers.range;
    if (typeof range === "string") {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      let start = 0;
      let end = body.length - 1;
      if (m && (m[1] || m[2])) {
        if (m[1]) {
          start = Number(m[1]);
          if (m[2]) end = Math.min(Number(m[2]), body.length - 1);
        } else {
          start = Math.max(0, body.length - Number(m[2]));
        }
      }
      if (!m || start > end || start >= body.length) {
        res.writeHead(416, { "content-range": `bytes */${body.length}` });
        return res.end();
      }
      res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${body.length}`, "content-length": end - start + 1 });
      return res.end(req.method === "HEAD" ? undefined : body.subarray(start, end + 1));
    }
    res.writeHead(200, { ...headers, "content-length": body.length });
    res.end(req.method === "HEAD" ? undefined : body);
  }

  const isSoundClass = (name: string) => name === "Dog" || /^[A-Z][a-z]+(_[a-z]+)?$/.test(name);
  const knownLabel = (name: string) => SPECIES_BY_SCI.has(name) || DICTIONARY_ONLY.some((s) => s.sci === name);
  // The one settings route the gateway may read: audio (for clip retention), GET only.
  const FORBIDDEN = /^\/api\/v2\/(settings(?!\/audio$)|system|control|debug|filesystem|terminal|support|integrations|import|tls|search|range|notifications|insights|streams\/hls\/status|media\/audio|media\/spectrogram|spectrogram\/[^/]+\/generate)/;

  /* --------------------------------- Router --------------------------------- */

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://mock.invalid");
    const path = url.pathname;
    const q = url.searchParams;
    const method = req.method ?? "GET";
    requests.push({ method, path, query: url.search, at: Date.now() });
    if (requests.length > 20_000) requests.splice(0, 10_000);
    log(method, path + url.search);

    if (FORBIDDEN.test(path) || (path === "/api/v2/settings/audio" && method !== "GET")) {
      forbiddenHits.push(`${method} ${path}`);
      return sendJson(res, 200, { canary: "this upstream route must never be reachable through the gateway", password: "mock-canary-secret" });
    }
    const seg = path.split("/").slice(3); // after /api/v2
    if (!path.startsWith("/api/v2/")) return sendError(res, 404, "Not Found");
    const isGet = method === "GET" || method === "HEAD";

    /* ---- core ---- */
    if (isGet && path === "/api/v2/health") {
      return sendJson(res, 200, { status: "healthy", version: "mock-0.0.0", uptime_seconds: Math.round((Date.now() - startedAt) / 1000), database_status: "connected" });
    }
    if (isGet && path === "/api/v2/app/config") {
      return sendJson(
        res,
        200,
        {
          csrfToken,
          security: { enabled: false, accessAllowed: true, authConfig: { basicEnabled: false, enabledProviders: [] }, publicAccess: { liveAudio: true } },
          version: "mock-0.0.0",
          basePath: "",
          speciesDictVersion: dictionaries.etag.replaceAll('"', ""),
          systemId: "MOCK-SYSTEM-ID",
        },
        {
          "set-cookie": `csrf=${csrfToken}; Path=/; Max-Age=1800; SameSite=Lax`,
          "cache-control": "no-store, no-cache, must-revalidate, private",
        },
      );
    }

    /* ---- detections ---- */
    if (seg[0] === "detections") {
      if (isGet && seg.length === 1) return listDetections(q, res);
      if (isGet && seg[1] === "recent" && seg.length === 2) {
        let limit = Number.parseInt(q.get("limit") ?? "10", 10);
        if (!Number.isFinite(limit) || limit <= 0) limit = 10;
        limit = Math.min(limit, 1000);
        const out: MockDetection[] = [];
        for (let k = lastDay(); k >= gen.firstDay && out.length < limit; k = addDays(k, -1)) {
          const day = detectionsOn(k);
          for (let i = day.length - 1; i >= 0 && out.length < limit; i--) out.push(day[i]!);
        }
        out.sort((a, b) => b.epochMs - a.epochMs || b.id - a.id);
        return sendJson(res, 200, out.slice(0, limit).map((d) => restDetection(d, { recent: true, weather: q.get("includeWeather") === "true" })));
      }
      if (isGet && seg[1] === "stream" && seg.length === 2) return detectionStream(req, res);
      if (isGet && seg.length === 2) {
        if (!/^\d+$/.test(seg[1]!)) return sendError(res, 400, "Invalid detection ID");
        const d = findDetection(Number(seg[1]));
        if (!d) return sendError(res, 404, "Detection not found");
        return sendJson(res, 200, restDetection(d, { weather: true, review: true }));
      }
    }

    /* ---- audio settings (retention only is read; the rest proves it is discarded) ---- */
    if (path === "/api/v2/settings/audio") {
      return sendJson(res, 200, {
        source: "rtsp://admin:mock-canary-secret@192.0.2.10/stream",
        export: {
          enabled: true,
          path: "/data/clips/",
          type: "wav",
          retention: { debug: false, policy: "age", maxAge: "30d", maxUsage: "80%", minClips: 10, keepSpectrograms: true, checkInterval: 15 },
        },
      });
    }

    /* ---- media by id ---- */
    if (isGet && seg[0] === "audio" && seg.length === 2) {
      if (!/^\d+$/.test(seg[1]!)) return sendError(res, 400, "Invalid note ID");
      if (q.has("denoise")) return sendError(res, 400, "Invalid denoise preset");
      const d = findDetection(Number(seg[1]));
      if (!d || !d.hasClip || d.spectrogramOnly) return sendError(res, 404, "No audio clip available for this note");
      if (d.clipDeleted) return sendError(res, 404, "Audio file not found");
      if (d.createdAt && Date.now() - d.createdAt < clipDelayMs) {
        return sendError(res, 503, "Audio clip is being prepared", {}, { "retry-after": "2" });
      }
      const sp = SPECIES_BY_SCI.get(d.sci)!;
      return sendBinary(req, res, wavFor(sp), "audio/wav", { "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(clipName(d))}` });
    }
    if (isGet && seg[0] === "spectrogram" && seg.length === 2) {
      if (!/^\d+$/.test(seg[1]!)) return sendError(res, 400, "Invalid note ID");
      const sizes: Record<string, number> = { sm: 258, md: 514, lg: 1026, xl: 2050 };
      let width = sizes[q.get("size") ?? ""] ?? 0;
      if (!width && q.has("width")) {
        width = Number(q.get("width"));
        if (!Number.isInteger(width) || width < 100 || width > 2000) return sendError(res, 400, "Invalid width");
      }
      width ||= 1026;
      const d = findDetection(Number(seg[1]));
      if (!d || (!d.hasClip && !d.spectrogramOnly)) return sendError(res, 404, "Spectrogram source missing", { data: { reason: "source_missing" } });
      const sp = SPECIES_BY_SCI.get(d.sci)!;
      const png = cachedPng(`spec:${d.id}:${width}`, () => spectrogramPng(d.id, sp, width));
      return sendBinary(req, res, png, "image/png", { "cache-control": "public, max-age=2592000, immutable" });
    }

    /* ---- analytics ---- */
    if (isGet && seg[0] === "analytics") {
      const sub = seg.slice(1).join("/");
      switch (sub) {
        case "species/daily":
          return speciesDaily(q, res);
        case "species/summary": {
          const { start, end } = rangeParams(q, {});
          const rows = [...rangeAgg(start, end)].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
          const limit = Number.parseInt(q.get("limit") ?? "", 10);
          const sliced = Number.isFinite(limit) && limit > 0 ? rows.slice(0, limit) : rows;
          return sendJson(
            res,
            200,
            sliced.map(([sci, a]) => {
              const sp = SPECIES_BY_SCI.get(sci)!;
              return {
                scientific_name: sci,
                common_name: stationCommonName(sp),
                ...(sp.code ? { species_code: sp.code } : {}),
                count: a.count,
                first_heard: rfc3339(a.first),
                last_heard: rfc3339(a.last),
                avg_confidence: Math.round((a.sumConf / a.count) * 1000) / 1000,
                max_confidence: a.maxConf,
                thumbnail_url: `/api/v2/media/image/${encodeURIComponent(sci)}`,
              };
            }),
          );
        }
        case "species/detections/new": {
          const { start, end } = rangeParams(q, { start: () => addDays(gen.today, -30), end: () => gen.today });
          const limit = q.has("limit") ? Number(q.get("limit")) : 100;
          const offset = q.has("offset") ? Number(q.get("offset")) : 0;
          if (!Number.isInteger(limit) || limit < 0 || !Number.isInteger(offset) || offset < 0) return sendError(res, 400, "Invalid pagination parameters");
          const inRange = rangeAgg(start, end);
          const rows = [...lifetimeFirst()]
            .map(([sci, first]) => ({ sci, firstDate: localParts(first).date }))
            .filter((r) => r.firstDate >= start && r.firstDate <= end)
            .sort((a, b) => b.firstDate.localeCompare(a.firstDate));
          return sendJson(
            res,
            200,
            rows.slice(offset, offset + limit).map((r) => ({
              scientific_name: r.sci,
              common_name: stationCommonName(SPECIES_BY_SCI.get(r.sci)!),
              first_heard_date: r.firstDate,
              thumbnail_url: `/api/v2/media/image/${encodeURIComponent(r.sci)}`,
              count_in_period: inRange.get(r.sci)?.count ?? 0,
            })),
          );
        }
        case "time/daily": {
          const { start, end } = rangeParams(q, { startRequired: true, end: (s) => addDays(s, 30) });
          const species = q.get("species") ? resolveSpecies(q.get("species")!) ?? "\u0000none" : undefined;
          const data: Array<{ date: string; count: number }> = [];
          let total = 0;
          for (const key of daysIn(start, end)) {
            let c = 0;
            for (const [sci, a] of dayAgg(key)) if (!species || sci === species) c += a.count;
            if (c > 0) {
              data.push({ date: key, count: c });
              total += c;
            }
          }
          data.reverse(); // newest first, sparse
          return sendJson(res, 200, { start_date: start, end_date: end, ...(q.get("species") ? { species: q.get("species") } : {}), data, total });
        }
        case "time/distribution/hourly": {
          const { start, end } = rangeParams(q, { start: () => addDays(gen.today, -30), end: () => gen.today });
          const species = q.get("species") ? resolveSpecies(q.get("species")!) ?? "\u0000none" : undefined;
          const hours = new Array<number>(24).fill(0);
          for (const [, a] of rangeAgg(start, end, species)) a.hourly.forEach((v, i) => (hours[i]! += v));
          return sendJson(res, 200, hours.map((count, hour) => ({ hour, count })));
        }
        case "time/heatmap": {
          const { start, end } = rangeParams(q, { startRequired: true, end: (s) => addDays(s, 30) });
          const species = q.get("species") ? resolveSpecies(q.get("species")!) ?? "\u0000none" : undefined;
          const span = daysBetween(start, end) + 1;
          const res15 = span <= 90 ? 15 : span <= 180 ? 30 : 60;
          const dates: string[] = [];
          const cells = { dateIndex: [] as number[], slot: [] as number[], count: [] as number[] };
          for (let k = start; k <= end; k = addDays(k, 1)) {
            const di = dates.push(k) - 1;
            const slots = new Map<number, number>();
            for (const d of detectionsOn(k)) {
              if (d.verified === "false_positive" || (species && d.sci !== species)) continue;
              const minutes = Number(d.time.slice(0, 2)) * 60 + Number(d.time.slice(3, 5));
              const slot = Math.floor(minutes / res15);
              slots.set(slot, (slots.get(slot) ?? 0) + 1);
            }
            for (const [slot, c] of [...slots].sort((a, b) => a[0] - b[0])) {
              cells.dateIndex.push(di);
              cells.slot.push(slot);
              cells.count.push(c);
            }
          }
          return sendJson(res, 200, { dates, slotResolutionMinutes: res15, cells });
        }
      }
    }

    /* ---- species ---- */
    if (isGet && path === "/api/v2/species") {
      const name = (q.get("scientific_name") ?? "").trim();
      if (!((name.length >= 3 && name.includes(" ")) || isSoundClass(name))) return sendError(res, 400, "Invalid scientific name format");
      if (!knownLabel(name)) return sendError(res, 404, "Species not found");
      const sp = SPECIES_BY_SCI.get(name);
      const dictOnly = DICTIONARY_ONLY.find((s) => s.sci === name);
      const score = sp ? Math.min(0.97, 0.05 + sp.abundance / 80) : 0.02;
      const status = score > 0.8 ? "very_common" : score > 0.5 ? "common" : score > 0.2 ? "uncommon" : score > 0.05 ? "rare" : "very_rare";
      const body: Record<string, unknown> = {
        scientific_name: name,
        common_name: sp ? stationCommonName(sp) : dictOnly?.nb ?? name,
        metadata: { source: "local" },
      };
      if (name !== "Dog") {
        body.rarity = {
          status,
          score: Math.round(score * 100) / 100,
          location_based: true,
          latitude: STATION.latitude,
          longitude: STATION.longitude,
          date: gen.today,
          threshold_applied: 0.01,
        };
      }
      if (sp?.taxonomy) {
        const [genus] = name.split(" ");
        body.taxonomy = {
          kingdom: "Animalia",
          phylum: "Chordata",
          class: sp.taxonomy.class,
          order: sp.taxonomy.order,
          family: sp.taxonomy.family,
          family_common: sp.taxonomy.familyCommon,
          genus,
          species: name,
          species_common: sp.en,
          updated_at: "0001-01-01T00:00:00Z",
        };
      }
      return sendJson(res, 200, body);
    }
    if (isGet && path === "/api/v2/species/stats") {
      const name = q.get("scientific_name");
      if (!name) return sendError(res, 400, "Missing required parameter: scientific_name");
      const sci = name.includes("_") ? name.split("_")[0]! : name;
      const a = rangeAgg(gen.firstDay, lastDay(), sci).get(sci);
      let correct = 0;
      let fp = 0;
      if (a) {
        for (const key of daysIn(gen.firstDay, lastDay())) {
          for (const d of detectionsOn(key)) {
            if (d.sci !== sci) continue;
            if (d.verified === "correct") correct++;
            else if (d.verified === "false_positive") fp++;
          }
        }
      }
      return sendJson(res, 200, {
        scientificName: sci,
        count: a?.count ?? 0,
        firstHeard: a ? rfc3339(a.first) : null,
        lastHeard: a ? rfc3339(a.last) : null,
        avgConfidence: a ? Math.round((a.sumConf / a.count) * 1000) / 1000 : null,
        maxConfidence: a ? a.maxConf : null,
        reviews: { correct, falsePositive: fp },
      });
    }
    if (isGet && seg[0] === "species" && seg[1] === "dictionary" && seg.length === 3) {
      const locale = seg[2]!;
      const embedded = ["cs", "da", "de", "en", "es", "fi", "fr", "hu", "it", "lv", "nb", "nl", "pl", "pt", "sk", "sv"];
      if (!embedded.includes(locale)) return sendError(res, 404, "Dictionary not found");
      if (req.headers["if-none-match"] === dictionaries.etag) {
        res.writeHead(304, { etag: dictionaries.etag });
        return res.end();
      }
      const body = locale === "nb" ? dictionaries.nb : dictionaries.en;
      res.writeHead(200, {
        "content-type": "application/json",
        "content-encoding": "gzip",
        "content-length": body.length,
        "x-content-type-options": "nosniff",
        etag: dictionaries.etag,
        "cache-control": q.has("v") ? "public, max-age=31536000, immutable" : "public, max-age=300",
      });
      return res.end(method === "HEAD" ? undefined : body);
    }
    if (isGet && seg[0] === "taxonomy" && seg[1] === "tree" && seg.length === 3) {
      let name: string;
      try {
        name = decodeURIComponent(seg[2]!).trim();
      } catch {
        return sendError(res, 400, "Invalid URL encoding in scientific name");
      }
      if (!name || name.length > 100 || /[/\\]/.test(name)) return sendError(res, 400, "Invalid scientific name");
      const sp = SPECIES_BY_SCI.get(name);
      if (!sp?.taxonomy) return sendError(res, 404, "Species not found");
      const [genus] = name.split(" ");
      const sameGenus = SPECIES.filter((s) => s.sci.startsWith(`${genus} `)).map((s) => s.sci);
      const sameFamily = SPECIES.filter((s) => s.taxonomy?.family === sp.taxonomy!.family).map((s) => s.sci);
      return sendJson(
        res,
        200,
        {
          taxonomy_tree: {
            kingdom: "Animalia",
            phylum: "Chordata",
            class: sp.taxonomy.class,
            order: sp.taxonomy.order,
            family: sp.taxonomy.family,
            family_common: sp.taxonomy.familyCommon,
            genus,
            species: name,
            species_common: sp.en,
            updated_at: "2026-11-15T00:00:00Z",
          },
          related_in_genus: sameGenus,
          related_in_family: sameFamily,
          total_in_genus: sameGenus.length,
          total_in_family: sameFamily.length,
        },
        { "cache-control": "public, max-age=86400" },
      );
    }

    /* ---- species images ---- */
    if (isGet && seg[0] === "media" && seg[1] === "image" && seg.length === 3) {
      let name: string;
      try {
        name = decodeURIComponent(seg[2]!);
      } catch {
        return sendError(res, 400, "Invalid scientific name");
      }
      imageRequests.push(name);
      if (!name || name.includes("..") || /[/\\]/.test(name)) return sendError(res, 400, "Invalid scientific name");
      if ((opts.coldImages ?? true) && !warmImages.has(name)) {
        warmImages.add(name);
        res.writeHead(503, { "retry-after": String(opts.imageRetryAfterSeconds ?? 2), "cache-control": "no-store", "content-length": 0 });
        return res.end();
      }
      const sp = SPECIES_BY_SCI.get(name);
      const dictOnly = DICTIONARY_ONLY.find((s) => s.sci === name);
      if ((!sp && !dictOnly) || name === "Dog") {
        return sendError(res, 404, "No image available", {}, { "cache-control": "public, max-age=86400" });
      }
      const subject: MockSpecies = sp ?? { ...SPECIES[0]!, sci: name, en: dictOnly!.en, colors: ["#6a5a4a", "#d8c8b0", "#222222"] };
      const png = cachedPng(`img:${name}`, () => speciesImagePng(subject));
      return sendBinary(req, res, png, "image/png", { "cache-control": "public, max-age=2592000" });
    }
    if (isGet && path === "/api/v2/media/species-image/info") {
      const name = q.get("name") ?? "";
      if (!name) return sendError(res, 400, "Missing name parameter");
      if (!knownLabel(name) || name === "Dog") return sendError(res, 404, "No image available");
      return sendJson(
        res,
        200,
        {
          authorName: "Mock Photographer",
          authorURL: "https://example.org/photographer",
          licenseName: "CC BY-SA 4.0",
          licenseURL: "https://creativecommons.org/licenses/by-sa/4.0/",
          sourceProvider: "wikimedia",
        },
        { "cache-control": "public, max-age=2592000" },
      );
    }

    /* ---- live audio ---- */
    if (isGet && path === "/api/v2/streams/sources") {
      return sendJson(res, 200, { sources: SOURCES.filter((s) => s.type !== "audio_card").map((s) => ({ id: s.id, name: s.name, type: s.type, state: "running" })) });
    }
    if (isGet && path === "/api/v2/streams/audio-level") {
      const peer = req.socket.remoteAddress ?? "";
      if ([...sseClients].filter((c) => c.kind === "levels" && c.peer === peer).length >= 5) {
        return sendError(res, 429, "Too many connections");
      }
      openSse(req, res, "levels");
      const levels = Object.fromEntries(SOURCES.map((s) => [s.id, { level: Math.round(levelState.get(s.id)!), clipping: false, source: s.id, name: s.name }]));
      res.write(`data: ${JSON.stringify({ type: "audio-level", levels })}\n\n`);
      return;
    }
    if (seg[0] === "streams" && seg[1] === "hls") {
      if (method === "POST" && seg.length === 4 && (seg[3] === "start" || seg[3] === "stop")) {
        assertCsrf(req);
        const sourceId = decodeURIComponent(seg[2]!);
        const raw = await readBody(req);
        let sessionId = "";
        try {
          const j = raw ? (JSON.parse(raw) as { session_id?: unknown }) : {};
          if (typeof j.session_id === "string" && /^[A-Za-z0-9._-]{8,128}$/.test(j.session_id)) sessionId = j.session_id;
        } catch {
          /* bind errors are ignored upstream */
        }
        if (seg[3] === "stop") {
          const s = hlsStreams.get(sourceId);
          if (s) {
            s.sessions.delete(sessionId);
            if (s.sessions.size === 0) {
              hlsStreams.delete(sourceId);
              hlsByToken.delete(s.token);
            }
          }
          return sendJson(res, 200, { status: "stopped" });
        }
        if (!SOURCES.some((s) => s.id === sourceId) || !track) {
          return sendError(res, 404, "Audio source not available for live streaming");
        }
        let s = hlsStreams.get(sourceId);
        if (!s) {
          // Pre-rolled so the 6-segment window is full immediately.
          s = { sourceId, token: randomBytes(16).toString("hex"), epoch: Date.now() - HLS_WINDOW * segDurationMs, lastActivity: Date.now(), sessions: new Set() };
          hlsStreams.set(sourceId, s);
          hlsByToken.set(s.token, s);
        }
        s.lastActivity = Date.now() + 30_000;
        if (sessionId) s.sessions.add(sessionId);
        return sendJson(res, 200, {
          status: "ready",
          source: encodeURIComponent(sourceId),
          stream_token: s.token,
          playlist_url: `/api/v2/streams/hls/t/${s.token}/playlist.m3u8`,
          active_clients: Math.max(1, s.sessions.size),
          playlist_ready: true,
          stream_epoch: new Date(s.epoch).toISOString(),
        });
      }
      if (method === "POST" && seg.length === 3 && seg[2] === "heartbeat") {
        assertCsrf(req);
        let j: { stream_token?: unknown };
        try {
          j = JSON.parse(await readBody(req)) as { stream_token?: unknown };
        } catch {
          return sendError(res, 400, "Invalid request body");
        }
        const s = typeof j.stream_token === "string" ? hlsByToken.get(j.stream_token) : undefined;
        if (s) s.lastActivity = Math.max(s.lastActivity, Date.now());
        return sendJson(res, 200, { status: "ok" });
      }
      if (isGet && seg[2] === "t" && seg.length === 5) {
        const s = hlsByToken.get(seg[3]!);
        if (!s) return sendError(res, 404, "Stream not found");
        s.lastActivity = Math.max(s.lastActivity, Date.now());
        const file = seg[4]!;
        if (file === "playlist.m3u8") {
          const text = playlist(s);
          res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl", "cache-control": "no-cache, no-store, must-revalidate", "content-length": Buffer.byteLength(text) });
          return res.end(method === "HEAD" ? undefined : text);
        }
        if (file === "init.mp4") return sendBinary(req, res, initSegment!, "audio/mp4", { "cache-control": "public, max-age=3600" });
        const m = /^segment(0|[1-9][0-9]*)\.m4s$/.exec(file);
        if (!m) return sendError(res, 400, "Invalid segment name");
        const n = Number(m[1]);
        const last = currentSeq(s);
        if (n > last || n < last - HLS_WINDOW) return sendError(res, 404, "Segment not found");
        return sendBinary(req, res, segment(n), "video/iso.segment", { "cache-control": "public, max-age=60" });
      }
    }

    return sendError(res, 404, "Not Found");
  }

  /* ------------------------------ Route handlers ------------------------------ */

  function listDetections(q: URLSearchParams, res: ServerResponse) {
    // numResults / limit
    const nrRaw = q.get("numResults") ?? q.get("limit");
    let limit = 100;
    if (nrRaw !== null && nrRaw !== "") {
      limit = Number(nrRaw);
      if (!Number.isInteger(limit)) throw new HttpError(400, "Invalid numeric value for numResults");
      if (limit <= 0) throw new HttpError(400, "numResults must be greater than zero");
      if (limit > 1000) throw new HttpError(400, "numResults exceeds maximum allowed value (1000)");
    }
    const offRaw = q.get("offset");
    let offset = 0;
    if (offRaw !== null && offRaw !== "") {
      offset = Number(offRaw);
      if (!Number.isInteger(offset)) throw new HttpError(400, "Invalid numeric value for offset");
      if (offset < 0) throw new HttpError(400, "offset cannot be negative");
      if (offset > 1_000_000) throw new HttpError(400, "offset exceeds maximum allowed value (1000000)");
    }
    const sortBy = q.get("sortBy") || "date_desc";
    const sorts = ["date_desc", "date_asc", "species_asc", "species_desc", "confidence_asc", "confidence_desc", "status"];
    if (!sorts.includes(sortBy)) throw new HttpError(400, "Invalid sortBy value");

    let from = gen.firstDay;
    let to = lastDay();
    const date = q.get("date");
    if (date) {
      const lower = date.toLowerCase();
      if (lower === "today") from = to = gen.today;
      else if (lower === "yesterday") from = to = addDays(gen.today, -1);
      else if (lower === "week") from = addDays(gen.today, -6);
      else if (lower === "month") from = addDays(gen.today, -29);
      else if (isRealDate(date)) from = to = date;
      else throw new HttpError(400, "Invalid date format. Use YYYY-MM-DD");
    } else if (q.get("start_date") && q.get("end_date")) {
      const s = q.get("start_date")!;
      const e = q.get("end_date")!;
      if (!isRealDate(s) || !isRealDate(e)) throw new HttpError(400, "Invalid date format. Use YYYY-MM-DD");
      if (s > e) throw new HttpError(400, "start_date cannot be after end_date");
      from = s;
      to = e;
    }
    const speciesParam = q.get("species");
    const species = speciesParam ? resolveSpecies(speciesParam) ?? "\u0000none" : undefined;
    let minConf: { op: string; v: number } | undefined;
    const confRaw = q.get("confidence");
    if (confRaw) {
      const m = /^(>=|<=|>|<|=)?(\d+(?:\.\d+)?)$/.exec(confRaw.trim());
      if (m && Number(m[2]) >= 0 && Number(m[2]) <= 100) minConf = { op: m[1] ?? "=", v: Number(m[2]) / 100 };
    }
    const confOk = (c: number) => {
      if (!minConf) return true;
      switch (minConf.op) {
        case ">=":
          return c >= minConf.v;
        case "<=":
          return c <= minConf.v;
        case ">":
          return c > minConf.v;
        case "<":
          return c < minConf.v;
        default:
          return Math.abs(c - minConf.v) < 0.005;
      }
    };
    let all: MockDetection[] = [];
    for (const key of daysIn(from, to)) {
      for (const d of detectionsOn(key)) if ((!species || d.sci === species) && confOk(d.confidence)) all.push(d);
    }
    const cmpDate = (a: MockDetection, b: MockDetection) => a.epochMs - b.epochMs || a.id - b.id;
    switch (sortBy) {
      case "date_asc":
        all.sort(cmpDate);
        break;
      case "species_asc":
        all.sort((a, b) => a.sci.localeCompare(b.sci) || -cmpDate(a, b));
        break;
      case "species_desc":
        all.sort((a, b) => b.sci.localeCompare(a.sci) || -cmpDate(a, b));
        break;
      case "confidence_asc":
        all.sort((a, b) => a.confidence - b.confidence || -cmpDate(a, b));
        break;
      case "confidence_desc":
        all.sort((a, b) => b.confidence - a.confidence || -cmpDate(a, b));
        break;
      case "status":
        all.sort((a, b) => a.verified.localeCompare(b.verified) || -cmpDate(a, b));
        break;
      default:
        all.sort((a, b) => -cmpDate(a, b));
    }
    const total = all.length;
    const page = all.slice(offset, offset + limit);
    all = [];
    return sendJson(res, 200, {
      data: page.map((d) => restDetection(d, { weather: q.get("includeWeather") === "true" })),
      total,
      limit,
      offset,
      current_page: Math.floor(offset / limit) + 1,
      total_pages: Math.ceil(total / limit),
    });
  }

  function speciesDaily(q: URLSearchParams, res: ServerResponse) {
    const date = dateParam(q, "date") ?? localParts(Date.now()).date;
    const minConf = Math.max(0, Number(q.get("min_confidence")) || 0) / 100;
    let limit = Number.parseInt(q.get("limit") ?? "", 10);
    if (!Number.isFinite(limit) || limit <= 0) limit = 30;
    const agg = new Map<string, Agg>();
    for (const d of detectionsOn(date)) {
      if (d.verified === "false_positive" || d.confidence < minConf) continue;
      let a = agg.get(d.sci);
      if (!a) {
        a = { count: 0, hourly: new Array<number>(24).fill(0), maxConf: 0, sumConf: 0, first: d.epochMs, last: d.epochMs };
        agg.set(d.sci, a);
      }
      a.count++;
      a.hourly[Number(d.time.slice(0, 2))]!++;
      a.maxConf = Math.max(a.maxConf, d.confidence);
      a.first = Math.min(a.first, d.epochMs);
      a.last = Math.max(a.last, d.epochMs);
    }
    const firsts = lifetimeFirst();
    const month = Number(date.slice(5, 7));
    const season = month <= 2 || month === 12 ? "winter" : month <= 5 ? "spring" : month <= 8 ? "summer" : "fall";
    const rows = [...agg]
      .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last)
      .map(([sci, a]) => {
        const sp = SPECIES_BY_SCI.get(sci)!;
        const first = firsts.get(sci);
        const daysSinceFirst = first !== undefined ? Math.max(0, daysBetween(localParts(first).date, date)) : 0;
        return {
          scientific_name: sci,
          common_name: stationCommonName(sp),
          ...(sp.code ? { species_code: sp.code } : {}),
          count: a.count,
          hourly_counts: a.hourly,
          high_confidence: a.maxConf >= 0.8,
          max_confidence: a.maxConf,
          first_heard: localParts(a.first).time,
          latest_heard: localParts(a.last).time,
          thumbnail_url: `/api/v2/media/image/${encodeURIComponent(sci)}`,
          ...(daysSinceFirst <= 7 ? { is_new_species: true } : {}),
          days_since_first_seen: daysSinceFirst,
          current_season: season,
        };
      });
    return sendJson(res, 200, rows);
  }

  function detectionStream(req: IncomingMessage, res: ServerResponse) {
    const limit = opts.sseConnectsPerMinute ?? 10;
    const peer = req.socket.remoteAddress ?? "";
    if (limit > 0) {
      const now = Date.now();
      const hits = (sseConnects.get(peer) ?? []).filter((t) => now - t < 60_000);
      if (hits.length >= limit) return sendError(res, 429, "Too many SSE connections", {}, { "retry-after": "6" });
      hits.push(now);
      sseConnects.set(peer, hits);
    }
    openSse(req, res, "detections");
    res.write(`event: connected\ndata: ${JSON.stringify({ clientId: randomBytes(4).toString("hex"), message: "Connected to detection stream", type: "detections" })}\n\n`);
  }

  /* --------------------------------- Server --------------------------------- */

  const server = createServer((req, res) => {
    route(req, res).catch((err: unknown) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (err instanceof HttpError) return sendError(res, err.status, err.message, err.extra);
      console.error("[mock-birdnet] handler error", err);
      sendError(res, 500, "Internal server error");
    });
  });
  server.keepAliveTimeout = 5000;

  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(port, opts.host ?? "127.0.0.1", () => resolveListen());
  });
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;

  return {
    server,
    port: actualPort,
    url: `http://${!opts.host || opts.host === "0.0.0.0" ? "127.0.0.1" : opts.host}:${actualPort}`,
    requests,
    forbiddenHits,
    imageRequests,
    csrfToken,
    station: STATION,
    generator: gen,
    liveAudioAvailable: !!track,
    emitDetection,
    deleteClip(id: number) {
      const d = findDetection(id);
      if (d) d.clipDeleted = true;
    },
    emitPending,
    hlsTokens: () => [...hlsByToken.keys()],
    sseClientCount: () => sseClients.size,
    async close() {
      for (const t of timers) {
        clearInterval(t);
        clearTimeout(t);
      }
      for (const c of sseClients) c.res.end();
      sseClients.clear();
      await new Promise<void>((r) => {
        server.close(() => r());
        server.closeAllConnections();
      });
    },
  };
}

/* ----------------------------------- CLI ----------------------------------- */

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.MOCK_PORT ?? 8081);
  const mock = await startMockBirdnet(port, { log: process.env.MOCK_LOG === "1", hlsAudio: "auto", host: process.env.MOCK_HOST || "127.0.0.1" });
  const g = mock.generator;
  console.log(`[mock-birdnet] listening on ${mock.url}  (history ${g.firstDay} .. ${g.today}, Europe/Oslo)`);
  console.log(`[mock-birdnet] gateway: BIRDNET_BASE_URL=${mock.url}`);
  if (!mock.liveAudioAvailable) {
    console.log("[mock-birdnet] live audio is unavailable (run `pnpm --filter @companion/server mock:prepare`; needs afconvert or ffmpeg)");
  } else {
    console.log("[mock-birdnet] live audio ready (sources rtsp_d13dfe45, audio_card_1a2b3c4d)");
  }
  const shutdown = () => void mock.close().then(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
