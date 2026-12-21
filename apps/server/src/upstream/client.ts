import { Readable } from "node:stream";
import type { FastifyBaseLogger } from "fastify";
import type { AppConfig } from "../config/env.js";
import { Semaphore } from "../utils/semaphore.js";

/**
 * The ONLY component that talks to BirdNET-Go.
 *
 * - The upstream host is fixed by deployment configuration; callers can only
 *   supply path segments through the typed helpers in `paths`, which encode
 *   every dynamic segment.
 * - Visitor headers, cookies, bodies and query strings are never forwarded.
 * - Redirects are never followed (prevents SSRF via upstream redirects).
 * - Upstream error bodies are never passed through; callers get an UpstreamError.
 */

export class UpstreamError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly retryAfterSeconds?: number,
    /** Parsed `data` object of BirdNET-Go's JSON error body, for internal branching only. */
    public readonly data?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "UpstreamError";
  }
}

const MAX_JSON_BYTES = 12 * 1024 * 1024;

type Query = Record<string, string | number | boolean | undefined | string[]>;

const enc = encodeURIComponent;

/** Every upstream path the gateway may request. Nothing else can be reached. */
export const paths = {
  health: () => "/api/v2/health",
  appConfig: () => "/api/v2/app/config",
  detections: () => "/api/v2/detections",
  detection: (id: string) => `/api/v2/detections/${enc(id)}`,
  recentDetections: () => "/api/v2/detections/recent",
  detectionStream: () => "/api/v2/detections/stream",
  audio: (id: string) => `/api/v2/audio/${enc(id)}`,
  // Read only for clip retention (policy, max age); every other field is discarded.
  audioSettings: () => "/api/v2/settings/audio",
  spectrogram: (id: string) => `/api/v2/spectrogram/${enc(id)}`,
  speciesDaily: () => "/api/v2/analytics/species/daily",
  speciesSummary: () => "/api/v2/analytics/species/summary",
  speciesNew: () => "/api/v2/analytics/species/detections/new",
  timeDaily: () => "/api/v2/analytics/time/daily",
  timeHourlyDistribution: () => "/api/v2/analytics/time/distribution/hourly",
  timeHeatmap: () => "/api/v2/analytics/time/heatmap",
  speciesInfo: () => "/api/v2/species",
  speciesStats: () => "/api/v2/species/stats",
  speciesDictionary: (locale: "en" | "nb") => `/api/v2/species/dictionary/${locale}`,
  taxonomyTree: (scientificName: string) => `/api/v2/taxonomy/tree/${enc(scientificName)}`,
  speciesImage: (scientificName: string) => `/api/v2/media/image/${enc(scientificName)}`,
  speciesImageInfo: () => "/api/v2/media/species-image/info",
  audioLevelStream: () => "/api/v2/streams/audio-level",
  streamSources: () => "/api/v2/streams/sources",
  hlsStart: (sourceId: string) => `/api/v2/streams/hls/${enc(sourceId)}/start`,
  hlsStop: (sourceId: string) => `/api/v2/streams/hls/${enc(sourceId)}/stop`,
  hlsHeartbeat: () => "/api/v2/streams/hls/heartbeat",
  hlsFile: (token: string, file: string) => `/api/v2/streams/hls/t/${enc(token)}/${enc(file)}`,
  authLogin: () => "/api/v2/auth/login",
} as const;

export interface MediaResponse {
  status: number;
  headers: Headers;
  body: Readable | null;
}

function buildUrl(base: string, path: string, query?: Query): URL {
  const url = new URL(path, base + "/");
  // Guard against any path trickery: the resolved origin must equal the configured origin.
  if (url.origin !== new URL(base).origin) throw new Error("refusing to build cross-origin upstream URL");
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) for (const item of v) url.searchParams.append(k, item);
      else url.searchParams.set(k, String(v));
    }
  }
  return url;
}

function parseRetryAfter(h: string | null): number | undefined {
  if (!h) return undefined;
  const n = Number(h);
  if (Number.isFinite(n) && n >= 0) return Math.min(n, 60);
  return undefined;
}

async function readJsonCapped(res: Response): Promise<unknown> {
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > MAX_JSON_BYTES) throw new UpstreamError(502, "upstream response too large");
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_JSON_BYTES) {
      await reader.cancel();
      throw new UpstreamError(502, "upstream response too large");
    }
    chunks.push(value);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new UpstreamError(502, "upstream returned invalid JSON");
  }
}

export class BirdnetClient {
  private readonly sem: Semaphore;
  private readonly mediaSem: Semaphore;
  private sessionToken: string | undefined;
  private loginPromise: Promise<void> | undefined;
  private csrf: { token: string; cookie: string; fetchedAt: number } | undefined;
  /** Updated on every successful upstream response. */
  lastSuccessAt: number | null = null;
  lastFailureAt: number | null = null;

  constructor(
    private readonly cfg: AppConfig["upstream"],
    private readonly log: FastifyBaseLogger,
  ) {
    this.sem = new Semaphore(cfg.maxConcurrency, 200);
    this.mediaSem = new Semaphore(cfg.maxConcurrency * 2, 400);
  }

  get hasCredentials(): boolean {
    return !!this.cfg.password;
  }

  private baseHeaders(accept: string): Record<string, string> {
    const h: Record<string, string> = { accept, "user-agent": "birdnet-companion-gateway" };
    if (this.sessionToken) h.authorization = `Bearer ${this.sessionToken}`;
    return h;
  }

  private markSuccess() {
    this.lastSuccessAt = Date.now();
  }
  private markFailure() {
    this.lastFailureAt = Date.now();
  }

  /** GET JSON from an allow-listed path. */
  async getJson<T = unknown>(path: string, query?: Query, opts: { timeoutMs?: number } = {}): Promise<T> {
    return this.sem.run(() => this.requestJson<T>("GET", path, query, undefined, opts.timeoutMs, true));
  }

  private async requestJson<T>(
    method: "GET" | "POST",
    path: string,
    query: Query | undefined,
    body: unknown,
    timeoutMs: number | undefined,
    allowRelogin: boolean,
  ): Promise<T> {
    const url = buildUrl(this.cfg.baseUrl, path, query);
    const headers = this.baseHeaders("application/json");
    if (method === "POST") {
      headers["content-type"] = "application/json";
      const csrf = await this.getCsrf();
      if (csrf) {
        headers["x-csrf-token"] = csrf.token;
        headers.cookie = `csrf=${csrf.cookie}`;
      }
    }
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs ?? this.cfg.timeoutMs),
      });
    } catch (err) {
      this.markFailure();
      const timeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new UpstreamError(timeout ? 504 : 502, timeout ? "upstream timeout" : "upstream unreachable");
    }
    if (res.status === 401 && allowRelogin && this.hasCredentials) {
      await res.body?.cancel();
      await this.login(true);
      return this.requestJson<T>(method, path, query, body, timeoutMs, false);
    }
    if (res.status === 403 && method === "POST" && allowRelogin) {
      // Possibly a stale CSRF pair; refresh once.
      await res.body?.cancel();
      this.csrf = undefined;
      return this.requestJson<T>(method, path, query, body, timeoutMs, false);
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      this.markFailure();
      throw new UpstreamError(502, "unexpected upstream redirect");
    }
    if (!res.ok) {
      let data: Record<string, unknown> | undefined;
      try {
        const j = (await readJsonCapped(res)) as { data?: Record<string, unknown> } | null;
        if (j && typeof j === "object" && j.data && typeof j.data === "object") data = j.data;
      } catch {
        /* ignore */
      }
      if (res.status >= 500) this.markFailure();
      else this.markSuccess();
      throw new UpstreamError(res.status, `upstream status ${res.status}`, parseRetryAfter(res.headers.get("retry-after")), data);
    }
    this.markSuccess();
    return (await readJsonCapped(res)) as T;
  }

  /** POST JSON (only used for HLS stream control). */
  async postJson<T = unknown>(path: string, body: unknown, opts: { timeoutMs?: number } = {}): Promise<T> {
    if (this.hasCredentials && !this.sessionToken) await this.login(false);
    return this.sem.run(() => this.requestJson<T>("POST", path, undefined, body, opts.timeoutMs, true));
  }

  /**
   * GET a media resource (audio, image, spectrogram, HLS segment) as a stream.
   * Only the listed request headers are forwarded, and only with validated values.
   */
  async getMedia(
    path: string,
    opts: { query?: Query; range?: string; ifNoneMatch?: string; ifModifiedSince?: string; timeoutMs?: number } = {},
  ): Promise<MediaResponse> {
    await this.mediaSem.acquire();
    let released = false;
    const release = () => {
      if (!released) {
        released = true;
        this.mediaSem.release();
      }
    };
    try {
      const url = buildUrl(this.cfg.baseUrl, path, opts.query);
      const headers = this.baseHeaders("*/*");
      if (opts.range && /^bytes=\d{0,15}-\d{0,15}$/.test(opts.range)) headers.range = opts.range;
      if (opts.ifNoneMatch && opts.ifNoneMatch.length < 200 && /^[\x21-\x7e\s]+$/.test(opts.ifNoneMatch)) {
        headers["if-none-match"] = opts.ifNoneMatch;
      }
      if (opts.ifModifiedSince && Number.isFinite(Date.parse(opts.ifModifiedSince))) {
        headers["if-modified-since"] = new Date(opts.ifModifiedSince).toUTCString();
      }
      let res: Response;
      try {
        res = await fetch(url, {
          headers,
          redirect: "manual",
          signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
        });
      } catch (err) {
        this.markFailure();
        const timeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
        throw new UpstreamError(timeout ? 504 : 502, timeout ? "upstream timeout" : "upstream unreachable");
      }
      if (res.status >= 300 && res.status < 400 && res.status !== 304) {
        await res.body?.cancel();
        throw new UpstreamError(502, "unexpected upstream redirect");
      }
      // A 503 with Retry-After is BirdNET-Go saying "still preparing this file" (e.g. a
      // species photo it is downloading): the station is up, so it is not a failure.
      const preparing = res.status === 503 && res.headers.has("retry-after");
      if (res.status >= 500 && !preparing) this.markFailure();
      else this.markSuccess();
      if (!res.body) {
        release();
        return { status: res.status, headers: res.headers, body: null };
      }
      const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream);
      body.once("close", release);
      body.once("end", release);
      body.once("error", release);
      return { status: res.status, headers: res.headers, body };
    } catch (err) {
      release();
      throw err;
    }
  }

  /** Read a small media response fully into memory (images, spectrograms, HLS files). */
  async getMediaBuffer(
    path: string,
    opts: { query?: Query; maxBytes: number; timeoutMs?: number },
  ): Promise<{ status: number; headers: Headers; body: Buffer }> {
    const res = await this.getMedia(path, { query: opts.query, timeoutMs: opts.timeoutMs });
    if (!res.body) return { status: res.status, headers: res.headers, body: Buffer.alloc(0) };
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of res.body) {
      total += (chunk as Buffer).length;
      if (total > opts.maxBytes) {
        res.body.destroy();
        throw new UpstreamError(502, "upstream media too large");
      }
      chunks.push(chunk as Buffer);
    }
    return { status: res.status, headers: res.headers, body: Buffer.concat(chunks) };
  }

  /** Open a long-lived SSE connection. Caller owns the returned response body. */
  async openEventStream(path: string, signal: AbortSignal): Promise<Response> {
    const url = buildUrl(this.cfg.baseUrl, path);
    const headers = this.baseHeaders("text/event-stream");
    headers["cache-control"] = "no-cache";
    const res = await fetch(url, { headers, redirect: "manual", signal });
    if (res.status === 401 && this.hasCredentials) {
      await res.body?.cancel();
      await this.login(true);
      return this.openEventStream(path, signal);
    }
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      throw new UpstreamError(res.status || 502, `event stream status ${res.status}`, parseRetryAfter(res.headers.get("retry-after")));
    }
    this.markSuccess();
    return res;
  }

  /* ---------------- Optional upstream authentication ---------------- */

  /**
   * Headless password login (only needed when BirdNET-Go requires auth for the
   * routes we use, e.g. Private Mode or live audio without public access).
   * Credentials stay in memory on the server and are never logged.
   */
  async login(force: boolean): Promise<void> {
    if (!this.hasCredentials) return;
    if (this.sessionToken && !force) return;
    if (this.loginPromise) return this.loginPromise;
    this.loginPromise = (async () => {
      try {
        this.sessionToken = undefined;
        const loginUrl = buildUrl(this.cfg.baseUrl, paths.authLogin());
        const res = await fetch(loginUrl, {
          method: "POST",
          headers: { accept: "application/json", "content-type": "application/json" },
          body: JSON.stringify({
            username: this.cfg.username ?? "",
            password: this.cfg.password,
            rememberBrowser: true,
          }),
          redirect: "manual",
          signal: AbortSignal.timeout(this.cfg.timeoutMs),
        });
        if (!res.ok) {
          await res.body?.cancel();
          throw new UpstreamError(res.status, "upstream login failed");
        }
        const j = (await res.json()) as { redirectUrl?: string };
        if (!j.redirectUrl || typeof j.redirectUrl !== "string") throw new UpstreamError(502, "upstream login: no redirect");
        // The callback URL must stay on the configured upstream origin.
        const cb = new URL(j.redirectUrl, this.cfg.baseUrl + "/");
        if (cb.origin !== new URL(this.cfg.baseUrl).origin || !cb.pathname.endsWith("/api/v2/auth/callback")) {
          throw new UpstreamError(502, "upstream login: unexpected callback");
        }
        const cbRes = await fetch(cb, {
          headers: { accept: "application/json" },
          redirect: "manual",
          signal: AbortSignal.timeout(this.cfg.timeoutMs),
        });
        await cbRes.body?.cancel();
        const cookies = cbRes.headers.getSetCookie();
        const session = cookies.map((c) => /^birdnet_session=([^;]+)/.exec(c)?.[1]).find(Boolean);
        if (!session) throw new UpstreamError(502, "upstream login: no session");
        this.sessionToken = session;
        this.log.info("authenticated with BirdNET-Go");
      } catch (err) {
        this.log.warn({ status: err instanceof UpstreamError ? err.status : undefined }, "BirdNET-Go login failed");
        throw err;
      } finally {
        this.loginPromise = undefined;
      }
    })();
    return this.loginPromise;
  }

  /** CSRF token pair for POSTs, obtained server-side from /app/config (never exposed). */
  private async getCsrf(): Promise<{ token: string; cookie: string } | undefined> {
    if (this.csrf && Date.now() - this.csrf.fetchedAt < 20 * 60_000) return this.csrf;
    const url = buildUrl(this.cfg.baseUrl, paths.appConfig());
    try {
      const res = await fetch(url, {
        headers: this.baseHeaders("application/json"),
        redirect: "manual",
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      });
      if (!res.ok) {
        await res.body?.cancel();
        return undefined;
      }
      const j = (await readJsonCapped(res)) as { csrfToken?: unknown } | null;
      const cookie = res.headers
        .getSetCookie()
        .map((c) => /^csrf=([^;]+)/.exec(c)?.[1])
        .find(Boolean);
      const token = typeof j?.csrfToken === "string" ? j.csrfToken : undefined;
      if (!token) return undefined;
      this.csrf = { token, cookie: cookie ?? token, fetchedAt: Date.now() };
      return this.csrf;
    } catch {
      return undefined;
    }
  }
}
