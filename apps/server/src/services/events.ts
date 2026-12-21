import type { Detection, Status } from "@companion/shared";
import { normaliseSseDetection } from "../adapters/birdnet/normalise.js";
import { upstreamPendingSchema } from "../adapters/birdnet/schemas.js";
import { paths, UpstreamError } from "../upstream/client.js";
import { isoWithOffset } from "../utils/time.js";
import type { ServiceContext } from "./context.js";
import type { DataService } from "./data.js";

/**
 * Real-time detections.
 *
 * One shared upstream SSE connection to BirdNET-Go is fanned out to all
 * visitors. Every event is re-validated and rebuilt from an allow-list of
 * fields (upstream SSE includes station coordinates and source ids, which
 * are dropped). Detections are de-duplicated by id.
 */

export interface PendingEntry {
  speciesId: string;
  scientificName: string;
  names: Detection["names"];
  status: "active" | "approved" | "rejected";
}

type Listener = (event: string, data: unknown) => void;

interface SseMessage {
  event: string;
  data: string;
}

/** Minimal SSE parser over a byte stream. */
export async function* parseSse(body: ReadableStream<Uint8Array>, maxEventBytes = 256 * 1024): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder();
  let buf = "";
  let event = "message";
  let data: string[] = [];
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buf += decoder.decode(value, { stream: true });
      if (buf.length > maxEventBytes * 2) throw new Error("SSE buffer overflow");
      let idx: number;
      while ((idx = buf.search(/\r?\n/)) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + (buf[idx] === "\r" ? 2 : 1));
        if (line === "") {
          if (data.length) yield { event, data: data.join("\n") };
          event = "message";
          data = [];
          continue;
        }
        if (line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon === -1 ? line : line.slice(0, colon);
        const val = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
        if (field === "event") event = val.slice(0, 64);
        else if (field === "data") {
          data.push(val);
          if (data.join("").length > maxEventBytes) throw new Error("SSE event too large");
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export class EventHub {
  private listeners = new Set<Listener>();
  private seen = new Set<string>();
  private seenOrder: string[] = [];
  private abort: AbortController | undefined;
  private stopped = false;
  private retryMs = 2000;
  connected = false;
  lastEventAt: number | null = null;
  private pending: PendingEntry[] = [];
  private onDetectionHooks: Array<(d: Detection) => void> = [];

  constructor(
    private readonly ctx: ServiceContext,
    private readonly data: DataService,
  ) {}

  get clientCount() {
    return this.listeners.size;
  }

  get currentPending() {
    return this.pending;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onDetection(fn: (d: Detection) => void) {
    this.onDetectionHooks.push(fn);
  }

  private broadcast(event: string, data: unknown) {
    for (const l of this.listeners) {
      try {
        l(event, data);
      } catch {
        /* a broken listener must not affect others */
      }
    }
  }

  broadcastStatus(status: Status) {
    this.broadcast("status", status);
  }

  start() {
    this.stopped = false;
    void this.loop();
  }

  stop() {
    this.stopped = true;
    this.abort?.abort();
  }

  private remember(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    this.seenOrder.push(id);
    if (this.seenOrder.length > 1000) this.seen.delete(this.seenOrder.shift()!);
    return true;
  }

  private async loop() {
    while (!this.stopped) {
      const ac = new AbortController();
      this.abort = ac;
      // BirdNET-Go closes streams after 30 minutes; reconnect proactively just before.
      const lifetime = setTimeout(() => ac.abort(), 29 * 60_000);
      try {
        const res = await this.ctx.client.openEventStream(paths.detectionStream(), ac.signal);
        this.connected = true;
        this.retryMs = 2000;
        this.ctx.log.info("realtime detection stream connected");
        // Reconcile anything missed while disconnected.
        this.invalidateCaches(false);
        for await (const msg of parseSse(res.body!)) {
          this.lastEventAt = Date.now();
          if (msg.event === "detection") await this.handleDetection(msg.data);
          else if (msg.event === "pending") this.handlePending(msg.data);
        }
      } catch (err) {
        if (!ac.signal.aborted) {
          const retryAfter = err instanceof UpstreamError ? err.retryAfterSeconds : undefined;
          if (retryAfter) this.retryMs = Math.max(this.retryMs, retryAfter * 1000);
          this.ctx.log.warn({ err: (err as Error).message }, "realtime detection stream error");
        }
      } finally {
        clearTimeout(lifetime);
        this.connected = false;
        // Without the stream we cannot know what is being heard: never show a stale "right now".
        if (this.pending.length) {
          this.pending = [];
          this.broadcast("pending", { entries: [], at: isoWithOffset(new Date(), this.ctx.cfg.timezone) });
        }
      }
      if (this.stopped) break;
      // Bounded exponential backoff with jitter.
      const wait = this.retryMs + Math.random() * 1000;
      this.retryMs = Math.min(this.retryMs * 2, 60_000);
      await new Promise((r) => setTimeout(r, wait).unref());
    }
  }

  private invalidateCaches(newSpecies: boolean) {
    const c = this.ctx.cache;
    c.invalidatePrefix("daily-species:");
    c.invalidatePrefix("day-detections:");
    c.invalidatePrefix("recent:");
    c.invalidatePrefix("detections:");
    if (newSpecies) {
      c.delete("lifetime-species");
      c.invalidatePrefix("new-species:");
    }
  }

  private async handleDetection(raw: string) {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    const base = normaliseSseDetection(json, {
      names: this.ctx.names,
      registry: this.ctx.registry,
      timezone: this.ctx.cfg.timezone,
    });
    if (!base || !this.remember(base.id)) return;
    const isNewSpecies = !!(json as { isNewSpecies?: unknown }).isNewSpecies || !this.ctx.registry.has(base.scientificName);
    this.ctx.registry.register(base.scientificName);
    this.invalidateCaches(isNewSpecies);

    // Prefer the authoritative REST record (exact timestamp, review state, clip status).
    let detection: Detection = base;
    try {
      this.ctx.cache.delete(`detection:${base.id}`);
      detection = await this.data.detection(base.id);
    } catch {
      /* fall back to the SSE-derived record */
    }
    for (const hook of this.onDetectionHooks) hook(detection);
    this.broadcast("detection", detection);
  }

  private handlePending(raw: string) {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    const entries = upstreamPendingSchema.parse(json);
    const next: PendingEntry[] = [];
    for (const e of entries.slice(0, 20)) {
      if (!e.scientificName || e.scientificName.length > 120) continue;
      const status = e.status === "approved" || e.status === "rejected" ? e.status : "active";
      next.push({
        speciesId: this.ctx.registry.register(e.scientificName),
        scientificName: e.scientificName,
        names: this.ctx.names.names(e.scientificName),
        status,
      });
    }
    this.pending = next;
    this.broadcast("pending", { entries: next, at: isoWithOffset(new Date(), this.ctx.cfg.timezone) });
  }
}
