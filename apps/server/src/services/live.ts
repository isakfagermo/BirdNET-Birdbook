import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import type { LiveSession, LiveSources } from "@companion/shared";
import { upstreamAudioLevelSchema, upstreamHlsStartSchema, upstreamStreamSourcesSchema } from "../adapters/birdnet/schemas.js";
import { paths, UpstreamError } from "../upstream/client.js";
import { TtlCache } from "../utils/cache.js";
import { isoWithOffset, minuteOfDay } from "../utils/time.js";
import type { ServiceContext } from "./context.js";
import { parseSse } from "./events.js";

/**
 * Live garden audio.
 *
 * Visitors never see BirdNET-Go's stream token. Each visitor gets a random,
 * short-lived listening session; the gateway maps it to ONE shared upstream
 * HLS stream per approved microphone, keeps that stream alive with heartbeats
 * while anyone listens, and releases it shortly after the last listener leaves.
 */

export class LiveUnavailableError extends Error {
  constructor(public readonly reason: "disabled" | "quiet-hours" | "upstream" | "capacity") {
    super(reason);
  }
}
export class LiveNotFoundError extends Error {}

/** Files a visitor may request from a live session. */
export const HLS_FILE_PATTERN = /^(init\.mp4|segment(0|[1-9][0-9]{0,18})\.m4s)$/;

interface Session {
  id: string;
  sourceId: string;
  ip: string;
  createdAt: number;
  expiresAt: number;
  lastSeen: number;
}

interface UpstreamStream {
  sourceId: string;
  token: string | undefined;
  upstreamSessionId: string;
  starting: Promise<void> | undefined;
  heartbeat: NodeJS.Timeout | undefined;
  releaseTimer: NodeJS.Timeout | undefined;
}

const SESSION_IDLE_MS = 45_000;
const RELEASE_GRACE_MS = 20_000;
const HEARTBEAT_MS = 20_000;
const MAX_SESSIONS_PER_IP = 3;

export class LiveService {
  private sessions = new Map<string, Session>();
  private streams = new Map<string, UpstreamStream>();
  private fileCache = new TtlCache(200, 8 * 1024 * 1024);
  private discovered: string[] = [];
  private discoveredAt = 0;
  private killSwitchOn = false;
  private sweeper: NodeJS.Timeout;
  private killSwitchTimer: NodeJS.Timeout | undefined;
  private levels = new Map<string, { level: number; clipping: boolean; at: number }>();
  private levelListeners = new Set<(sourceId: string, level: number, clipping: boolean) => void>();
  private levelAbort: AbortController | undefined;

  constructor(private readonly ctx: ServiceContext) {
    this.sweeper = setInterval(() => this.sweep(), 5000);
    this.sweeper.unref();
    if (ctx.cfg.killSwitchFile) {
      const check = () => {
        const on = existsSync(ctx.cfg.killSwitchFile!);
        if (on && !this.killSwitchOn) {
          ctx.log.warn("audio kill switch engaged: stopping all public audio");
          for (const s of [...this.sessions.values()]) this.release(s.id);
        }
        this.killSwitchOn = on;
      };
      check();
      this.killSwitchTimer = setInterval(check, 3000);
      this.killSwitchTimer.unref();
    }
  }

  /** True when public audio of any kind (live or recordings) must be refused right now. */
  get audioKilled(): boolean {
    return this.killSwitchOn;
  }

  stop() {
    clearInterval(this.sweeper);
    if (this.killSwitchTimer) clearInterval(this.killSwitchTimer);
    this.levelAbort?.abort();
    for (const s of [...this.sessions.values()]) this.release(s.id);
  }

  private availability(): LiveUnavailableError["reason"] | undefined {
    if (!this.ctx.cfg.features.liveAudio || this.killSwitchOn) return "disabled";
    const q = this.ctx.cfg.live.quietHours;
    if (q) {
      const m = minuteOfDay(this.ctx.cfg.timezone);
      const inQuiet = q.startMinute <= q.endMinute ? m >= q.startMinute && m < q.endMinute : m >= q.startMinute || m < q.endMinute;
      if (inQuiet) return "quiet-hours";
    }
    return undefined;
  }

  /** Approved sources: the operator's LIVE_SOURCES list, else auto-discovered ids with neutral names. */
  private async approvedSources(): Promise<{ id: string; name: string }[]> {
    const configured = this.ctx.cfg.live.sources;
    if (configured.length) {
      return configured.map((s, i) => ({ id: s.id, name: s.name ?? (configured.length > 1 ? `Microphone ${i + 1}` : "Microphone") }));
    }
    if (Date.now() - this.discoveredAt > 5 * 60_000 || this.discovered.length === 0) {
      const ids = new Set<string>();
      try {
        const raw = await this.ctx.client.getJson(paths.streamSources());
        for (const s of upstreamStreamSourcesSchema.parse(raw ?? {}).sources) ids.add(s.id);
      } catch {
        /* sound-card stations have no stream sources */
      }
      for (const id of this.levels.keys()) ids.add(id);
      if (ids.size === 0) {
        // Sound-card sources only appear in the audio-level stream; take one snapshot.
        await this.snapshotLevelSources();
        for (const id of this.levels.keys()) ids.add(id);
      }
      this.discovered = [...ids].filter((id) => /^[A-Za-z0-9_.:-]{1,64}$/.test(id)).sort();
      this.discoveredAt = Date.now();
    }
    return this.discovered.map((id, i) => ({ id, name: this.discovered.length > 1 ? `Microphone ${i + 1}` : "Microphone" }));
  }

  async listSources(): Promise<LiveSources> {
    const reason = this.availability();
    if (reason) return { available: false, reason, sources: [] };
    try {
      const sources = await this.approvedSources();
      if (!sources.length) return { available: false, reason: "upstream", sources: [] };
      if (this.sessions.size >= this.ctx.cfg.live.maxListeners) return { available: false, reason: "capacity", sources };
      return { available: true, sources };
    } catch {
      return { available: false, reason: "upstream", sources: [] };
    }
  }

  async createSession(sourceId: string, ip: string): Promise<LiveSession> {
    const reason = this.availability();
    if (reason) throw new LiveUnavailableError(reason);
    const sources = await this.approvedSources();
    if (!sources.some((s) => s.id === sourceId)) throw new LiveNotFoundError("source");
    if (this.sessions.size >= this.ctx.cfg.live.maxListeners) throw new LiveUnavailableError("capacity");
    const perIp = [...this.sessions.values()].filter((s) => s.ip === ip);
    if (perIp.length >= MAX_SESSIONS_PER_IP) {
      // Replace the oldest session from this visitor instead of refusing (e.g. page reloads).
      perIp.sort((a, b) => a.createdAt - b.createdAt);
      this.release(perIp[0]!.id);
    }

    await this.ensureStream(sourceId);

    const now = Date.now();
    const session: Session = {
      id: randomBytes(18).toString("base64url"),
      sourceId,
      ip,
      createdAt: now,
      lastSeen: now,
      expiresAt: now + this.ctx.cfg.live.maxSessionMinutes * 60_000,
    };
    this.sessions.set(session.id, session);
    const stream = this.streams.get(sourceId);
    if (stream?.releaseTimer) {
      clearTimeout(stream.releaseTimer);
      stream.releaseTimer = undefined;
    }
    this.ensureLevelStream();
    return {
      id: session.id,
      sourceId,
      playlistUrl: `/api/v1/live/${session.id}/playlist.m3u8`,
      levelUrl: `/api/v1/live/${session.id}/level`,
      heartbeatSeconds: 15,
      expiresAt: isoWithOffset(new Date(session.expiresAt), this.ctx.cfg.timezone),
    };
  }

  /** Validate a session id and mark activity. Throws if missing/expired. */
  touch(sessionId: string): Session {
    const s = this.sessions.get(sessionId);
    if (!s) throw new LiveNotFoundError("session");
    const now = Date.now();
    if (now > s.expiresAt || this.availability()) {
      this.release(sessionId);
      throw new LiveNotFoundError("session");
    }
    s.lastSeen = now;
    return s;
  }

  release(sessionId: string): boolean {
    const s = this.sessions.get(sessionId);
    if (!s) return false;
    this.sessions.delete(sessionId);
    const remaining = [...this.sessions.values()].some((x) => x.sourceId === s.sourceId);
    if (!remaining) this.scheduleRelease(s.sourceId);
    if (this.sessions.size === 0) {
      // No listeners: close the shared level stream too.
      this.levelAbort?.abort();
      this.levelAbort = undefined;
    }
    return true;
  }

  private sweep() {
    const now = Date.now();
    for (const s of [...this.sessions.values()]) {
      if (now > s.expiresAt || now - s.lastSeen > SESSION_IDLE_MS) this.release(s.id);
    }
  }

  /* ------------------------- Upstream stream lifecycle ------------------------- */

  private async ensureStream(sourceId: string): Promise<UpstreamStream> {
    let stream = this.streams.get(sourceId);
    if (!stream) {
      stream = {
        sourceId,
        token: undefined,
        upstreamSessionId: `gw-${randomBytes(8).toString("hex")}`,
        starting: undefined,
        heartbeat: undefined,
        releaseTimer: undefined,
      };
      this.streams.set(sourceId, stream);
    }
    if (stream.token) return stream;
    await this.startUpstream(stream);
    return stream;
  }

  private startUpstream(stream: UpstreamStream): Promise<void> {
    if (stream.starting) return stream.starting;
    stream.starting = (async () => {
      try {
        const raw = await this.ctx.client.postJson(
          paths.hlsStart(stream.sourceId),
          { session_id: stream.upstreamSessionId },
          { timeoutMs: 25_000 },
        );
        const parsed = upstreamHlsStartSchema.safeParse(raw);
        if (!parsed.success) throw new LiveUnavailableError("upstream");
        stream.token = parsed.data.stream_token;
        if (!stream.heartbeat) {
          stream.heartbeat = setInterval(() => void this.heartbeat(stream), HEARTBEAT_MS);
          stream.heartbeat.unref();
        }
      } catch (err) {
        if (err instanceof LiveUnavailableError) throw err;
        this.ctx.log.warn({ status: err instanceof UpstreamError ? err.status : undefined }, "could not start live stream");
        throw new LiveUnavailableError("upstream");
      } finally {
        stream.starting = undefined;
      }
    })();
    return stream.starting;
  }

  private async heartbeat(stream: UpstreamStream) {
    if (!stream.token) return;
    try {
      await this.ctx.client.postJson(paths.hlsHeartbeat(), {
        stream_token: stream.token,
        session_id: stream.upstreamSessionId,
      });
    } catch {
      /* playlist requests also keep the stream alive; a 404 there triggers a restart */
    }
  }

  private scheduleRelease(sourceId: string) {
    const stream = this.streams.get(sourceId);
    if (!stream || stream.releaseTimer) return;
    stream.releaseTimer = setTimeout(() => {
      stream.releaseTimer = undefined;
      if ([...this.sessions.values()].some((s) => s.sourceId === sourceId)) return;
      if (stream.heartbeat) clearInterval(stream.heartbeat);
      stream.heartbeat = undefined;
      const token = stream.token;
      stream.token = undefined;
      this.streams.delete(sourceId);
      // Stopping requires upstream credentials; without them BirdNET-Go expires the stream after inactivity.
      if (token && this.ctx.client.hasCredentials) {
        void this.ctx.client
          .postJson(paths.hlsStop(sourceId), { session_id: stream.upstreamSessionId })
          .catch(() => undefined);
      }
    }, RELEASE_GRACE_MS);
    stream.releaseTimer.unref();
  }

  /* --------------------------------- Media --------------------------------- */

  /** Fetch and sanitise the playlist for a session. URIs are rewritten to companion-owned paths. */
  async playlist(sessionId: string): Promise<string> {
    const session = this.touch(sessionId);
    const stream = await this.ensureStream(session.sourceId);
    const fetchOnce = async () => {
      const token = stream.token!;
      return this.fileCache.wrap(`pl:${token}`, 700, async () => {
        const res = await this.ctx.client.getMediaBuffer(paths.hlsFile(token, "playlist.m3u8"), {
          maxBytes: 64 * 1024,
          timeoutMs: 10_000,
        });
        if (res.status === 404) throw new UpstreamError(404, "stale stream");
        if (res.status !== 200) throw new UpstreamError(res.status, "playlist error");
        return res.body.toString("utf8");
      });
    };
    let text: string;
    try {
      text = await fetchOnce();
    } catch (err) {
      if (err instanceof UpstreamError && err.status === 404) {
        // Upstream stream was torn down (restart, settings change). Start a new one transparently.
        stream.token = undefined;
        await this.startUpstream(stream);
        text = await fetchOnce();
      } else throw err;
    }
    return rewritePlaylist(text);
  }

  async file(sessionId: string, file: string): Promise<{ body: Buffer; contentType: string }> {
    if (!HLS_FILE_PATTERN.test(file)) throw new LiveNotFoundError("file");
    const session = this.touch(sessionId);
    const stream = await this.ensureStream(session.sourceId);
    const token = stream.token!;
    const body = await this.fileCache.wrap(`f:${token}:${file}`, 30_000, async () => {
      const res = await this.ctx.client.getMediaBuffer(paths.hlsFile(token, file), { maxBytes: 2 * 1024 * 1024, timeoutMs: 10_000 });
      if (res.status === 404) throw new LiveNotFoundError("file");
      if (res.status !== 200) throw new UpstreamError(res.status, "segment error");
      return res.body;
    });
    return { body, contentType: file.endsWith(".mp4") ? "audio/mp4" : "audio/mp4" };
  }

  /* ------------------------------ Audio level ------------------------------ */

  subscribeLevel(sessionId: string, fn: (level: number, clipping: boolean) => void): () => void {
    const session = this.touch(sessionId);
    const listener = (sourceId: string, level: number, clipping: boolean) => {
      if (sourceId === session.sourceId) fn(level, clipping);
    };
    this.levelListeners.add(listener);
    this.ensureLevelStream();
    return () => this.levelListeners.delete(listener);
  }

  /** One shared upstream audio-level SSE while anyone is listening. */
  private ensureLevelStream() {
    if (this.levelAbort || this.sessions.size === 0) return;
    const ac = new AbortController();
    this.levelAbort = ac;
    void (async () => {
      let backoff = 2000;
      while (!ac.signal.aborted && this.sessions.size > 0) {
        const lifetime = setTimeout(() => ac.abort(), 29 * 60_000);
        try {
          const res = await this.ctx.client.openEventStream(paths.audioLevelStream(), ac.signal);
          backoff = 2000;
          for await (const msg of parseSse(res.body!, 64 * 1024)) {
            this.handleLevel(msg.data);
          }
        } catch {
          /* reconnect below */
        } finally {
          clearTimeout(lifetime);
        }
        if (ac.signal.aborted) break;
        await new Promise((r) => setTimeout(r, backoff).unref());
        backoff = Math.min(backoff * 2, 30_000);
      }
      if (this.levelAbort === ac) this.levelAbort = undefined;
    })();
  }

  private handleLevel(raw: string) {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    const parsed = upstreamAudioLevelSchema.safeParse(json);
    if (!parsed.success) return;
    const now = Date.now();
    for (const [id, v] of Object.entries(parsed.data.levels)) {
      if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(id)) continue;
      const level = Math.max(0, Math.min(100, Math.round(v.level)));
      this.levels.set(id, { level, clipping: v.clipping, at: now });
      for (const l of this.levelListeners) l(id, level, v.clipping);
    }
  }

  /** Briefly connect to the level stream to discover sound-card source ids. */
  private async snapshotLevelSources() {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 4000);
    try {
      const res = await this.ctx.client.openEventStream(paths.audioLevelStream(), ac.signal);
      for await (const msg of parseSse(res.body!, 64 * 1024)) {
        this.handleLevel(msg.data);
        if (this.levels.size > 0) break;
      }
    } catch {
      /* ignore */
    } finally {
      clearTimeout(t);
      ac.abort();
    }
  }

  get listenerCount() {
    return this.sessions.size;
  }
}

/**
 * Rebuild an HLS media playlist keeping only known tags, and point every URI at
 * the companion's own segment route. Anything unexpected is dropped.
 */
export function rewritePlaylist(text: string): string {
  const out: string[] = [];
  const allowedTags = /^#(EXTM3U|EXT-X-VERSION|EXT-X-INDEPENDENT-SEGMENTS|EXT-X-TARGETDURATION|EXT-X-MEDIA-SEQUENCE|EXT-X-DISCONTINUITY-SEQUENCE|EXT-X-DISCONTINUITY|EXT-X-PROGRAM-DATE-TIME|EXTINF|EXT-X-ENDLIST)(:|$)/;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#EXT-X-MAP:")) {
      const m = /URI="([^"]+)"/.exec(line);
      if (m && HLS_FILE_PATTERN.test(m[1]!)) out.push(`#EXT-X-MAP:URI="segments/${m[1]}"`);
      continue;
    }
    if (line.startsWith("#")) {
      if (allowedTags.test(line) && line.length < 200) out.push(line);
      continue;
    }
    if (HLS_FILE_PATTERN.test(line)) out.push(`segments/${line}`);
    else if (out.length && out[out.length - 1]!.startsWith("#EXTINF")) out.pop(); // drop orphan EXTINF
  }
  return out.join("\n") + "\n";
}
