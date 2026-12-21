import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  createLiveSessionBodySchema,
  DETECTION_ID_PATTERN,
  SPECIES_ID_PATTERN,
  statsPeriodSchema,
  type PublicStationConfig,
  type Status,
} from "@companion/shared";
import type { AppContext } from "../app.js";
import { BadRequestError, FeatureDisabledError, sendError } from "../security/errors.js";
import { paths, UpstreamError } from "../upstream/client.js";
import { RecordingDeletedError } from "../services/clips.js";
import { isValidDateKey, isoWithOffset } from "../utils/time.js";

const dateKey = z.string().refine(isValidDateKey, "invalid date");
const detectionId = z.string().regex(DETECTION_ID_PATTERN);
const speciesId = z.string().regex(SPECIES_ID_PATTERN);

const detectionsQuery = z
  .object({
    date: dateKey.optional(),
    from: dateKey.optional(),
    to: dateKey.optional(),
    species: z
      .string()
      .max(1100)
      .optional()
      .transform((v) => (v ? v.split(",").filter(Boolean) : []))
      .pipe(z.array(speciesId).max(10)),
    minConfidence: z.coerce.number().min(0).max(1).optional(),
    sort: z.enum(["newest", "oldest", "confidence"]).default("newest"),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(500).default(30),
  })
  .strict()
  .refine((q) => !(q.from && q.to && q.from > q.to), "from after to")
  .refine((q) => !!q.from === !!q.to, "from and to go together");

const statsQuery = z
  .object({
    period: statsPeriodSchema.default("7d"),
    from: dateKey.optional(),
    to: dateKey.optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

const speciesListQuery = z.object({ category: z.enum(["bird", "other", "all"]).default("bird") }).strict();
const spectrogramQuery = z.object({ size: z.enum(["md", "lg"]).default("lg") }).strict();
const audioQuery = z.object({ download: z.enum(["1"]).optional() }).strict();
const empty = z.object({}).strict();

const ALLOWED_AUDIO_TYPES = /^audio\/(wav|x-wav|wave|flac|x-flac|mpeg|mp4|aac|ogg|opus)$/;

function noStore(reply: FastifyReply) {
  reply.header("cache-control", "no-store");
}

export async function registerApiRoutes(app: FastifyInstance, ctx: AppContext) {
  const { cfg, data, stats, events, live, images, client, clips } = ctx;
  const rl = cfg.rateLimits;
  const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: "1 minute" } } });

  const handle =
    <T>(fn: (req: FastifyRequest, reply: FastifyReply) => Promise<T>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      try {
        const result = await fn(req, reply);
        if (reply.sent) return;
        return result;
      } catch (err) {
        if (!(err instanceof UpstreamError) && !(err instanceof z.ZodError) && !(err instanceof BadRequestError)) {
          req.log.debug({ err: (err as Error).message }, "request failed");
        }
        return sendError(reply, err);
      }
    };

  const recordingsAllowed = () => cfg.features.recordings && !live.audioKilled;

  /* ------------------------------ Config & status ------------------------------ */

  app.get(
    "/api/v1/config",
    limit(rl.general),
    handle(async (req, reply) => {
      empty.parse(req.query);
      const body: PublicStationConfig = {
        appName: cfg.branding.appName,
        shortName: cfg.branding.shortName,
        description: cfg.branding.description,
        defaultLocale: cfg.branding.defaultLocale,
        detectBrowserLocale: cfg.branding.detectBrowserLocale,
        supportedLocales: ["en", "nb"],
        timezone: cfg.timezone,
        themeColor: cfg.branding.themeColor,
        features: {
          liveAudio: cfg.features.liveAudio && !live.audioKilled,
          recordings: recordingsAllowed(),
          spectrograms: cfg.features.spectrograms,
          statistics: cfg.features.statistics,
          downloads: cfg.features.downloads && recordingsAllowed(),
        },
        limits: { maxPageSize: cfg.maxPageSize, maxLiveSessionMinutes: cfg.live.maxSessionMinutes },
        version: cfg.version,
      };
      reply.header("cache-control", "no-cache");
      return body;
    }),
  );

  app.get(
    "/api/v1/status",
    limit(rl.general),
    handle(async (req, reply) => {
      empty.parse(req.query);
      noStore(reply);
      return ctx.status();
    }),
  );

  /* -------------------------------- Dashboard -------------------------------- */

  app.get(
    "/api/v1/dashboard/today",
    limit(rl.general),
    handle(async (req, reply) => {
      empty.parse(req.query);
      reply.header("cache-control", "no-cache");
      return data.today();
    }),
  );

  /* -------------------------------- Detections -------------------------------- */

  app.get(
    "/api/v1/detections",
    limit(rl.general),
    handle(async (req, reply) => {
      const q = detectionsQuery.parse(req.query);
      if (q.pageSize > cfg.maxPageSize) throw new BadRequestError("page size");
      // Bound multi-species merge depth: BirdNET-Go returns at most 1000 rows per request.
      if (q.species.length > 1 && q.page * q.pageSize > 1000) throw new BadRequestError("too deep");
      const species = await Promise.all(q.species.map((id) => data.resolveSpecies(id).catch(() => {
        throw new BadRequestError("unknown species");
      })));
      reply.header("cache-control", "no-cache");
      return data.detections({
        date: q.date,
        from: q.from,
        to: q.to,
        species,
        minConfidence: q.minConfidence,
        sort: q.sort,
        page: q.page,
        pageSize: q.pageSize,
      });
    }),
  );

  app.get(
    "/api/v1/detections/latest",
    limit(rl.general),
    handle(async (req, reply) => {
      empty.parse(req.query);
      reply.header("cache-control", "no-cache");
      return { detection: await data.latest() };
    }),
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/detections/:id",
    limit(rl.general),
    handle(async (req, reply) => {
      empty.parse(req.query);
      const id = detectionId.parse((req.params as { id: string }).id);
      reply.header("cache-control", "no-cache");
      return data.detection(id);
    }),
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/detections/:id/audio",
    limit(rl.media),
    handle(async (req, reply) => {
      if (!recordingsAllowed()) throw new FeatureDisabledError();
      const q = audioQuery.parse(req.query);
      if (q.download && !cfg.features.downloads) throw new FeatureDisabledError();
      const id = detectionId.parse((req.params as { id: string }).id);
      const h = req.headers;
      const res = await client.getMedia(paths.audio(id), {
        range: typeof h.range === "string" ? h.range : undefined,
        ifNoneMatch: typeof h["if-none-match"] === "string" ? h["if-none-match"] : undefined,
        ifModifiedSince: typeof h["if-modified-since"] === "string" ? h["if-modified-since"] : undefined,
        timeoutMs: 20_000,
      });
      const status = res.status;
      if (status === 304) {
        res.body?.destroy();
        return reply.code(304).send();
      }
      if (status === 404 || status === 410) {
        res.body?.destroy();
        // A detection that had a clip but whose file is gone was cleaned up by
        // BirdNET-Go's retention; anything else (no clip, unknown id) is a plain 404.
        const known = await data.detection(id).catch(() => undefined);
        if (known?.recordingStatus === "available") {
          clips.markGone(id);
          throw new RecordingDeletedError();
        }
        throw new UpstreamError(404, "audio");
      }
      if (status !== 200 && status !== 206) {
        res.body?.destroy();
        throw new UpstreamError(status === 416 ? 400 : status, "audio", Number(res.headers.get("retry-after")) || undefined);
      }
      const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      if (!ALLOWED_AUDIO_TYPES.test(type)) {
        res.body?.destroy();
        throw new UpstreamError(502, "unexpected audio type");
      }
      const ext = type.includes("wav") ? "wav" : type.includes("flac") ? "flac" : type.includes("mpeg") ? "mp3" : type.includes("ogg") || type.includes("opus") ? "ogg" : "m4a";
      reply.code(status);
      reply.header("content-type", type);
      for (const k of ["content-length", "content-range", "etag", "last-modified"]) {
        const v = res.headers.get(k);
        if (v && v.length < 200) reply.header(k, v);
      }
      reply.header("accept-ranges", "bytes");
      // Private: publication can be switched off at any time, so avoid edge caching.
      reply.header("cache-control", "private, max-age=3600, no-transform");
      reply.header("content-disposition", `${q.download ? "attachment" : "inline"}; filename="recording-${id}.${ext}"`);
      return reply.send(res.body);
    }),
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/detections/:id/spectrogram",
    limit(rl.media),
    handle(async (req, reply) => {
      if (!cfg.features.spectrograms) throw new FeatureDisabledError();
      const q = spectrogramQuery.parse(req.query);
      const id = detectionId.parse((req.params as { id: string }).id);
      const res = await client.getMediaBuffer(paths.spectrogram(id), {
        query: { size: q.size, raw: "true" },
        maxBytes: 6 * 1024 * 1024,
        timeoutMs: 30_000,
      });
      const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      if (res.status !== 200 || type !== "image/png") {
        throw new UpstreamError(res.status === 200 ? 502 : res.status, "spectrogram", Number(res.headers.get("retry-after")) || undefined);
      }
      reply.header("content-type", "image/png");
      reply.header("cache-control", "public, max-age=86400");
      return reply.send(res.body);
    }),
  );

  /* --------------------------------- Species --------------------------------- */

  app.get(
    "/api/v1/species",
    limit(rl.general),
    handle(async (req, reply) => {
      const q = speciesListQuery.parse(req.query);
      reply.header("cache-control", "no-cache");
      return data.speciesList(q.category);
    }),
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/species/:id",
    limit(rl.general),
    handle(async (req, reply) => {
      empty.parse(req.query);
      const id = speciesId.parse((req.params as { id: string }).id);
      reply.header("cache-control", "no-cache");
      return data.speciesDetail(id);
    }),
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/species/:id/image",
    limit(rl.media),
    handle(async (req, reply) => {
      empty.parse(req.query);
      const id = speciesId.parse((req.params as { id: string }).id);
      const sci = await data.resolveSpecies(id);
      const img = await images.get(sci);
      if (!img) throw new UpstreamError(404, "no image");
      // Long browser caching plus an ETag, so phones revalidate cheaply instead of re-downloading.
      reply.header("cache-control", "public, max-age=2592000, stale-while-revalidate=604800");
      reply.header("etag", img.etag);
      if (req.headers["if-none-match"] === img.etag) return reply.code(304).send();
      reply.header("content-type", img.type);
      return reply.send(img.body);
    }),
  );

  /* ------------------------------- Statistics ------------------------------- */

  const statsRoute = <T>(name: string, fn: (period: z.infer<typeof statsPeriodSchema>, r: { from: string; to: string }, limit: number) => Promise<T>) =>
    app.get(
      `/api/v1/statistics/${name}`,
      limit(rl.statistics),
      handle(async (req, reply) => {
        if (!cfg.features.statistics) throw new FeatureDisabledError();
        const q = statsQuery.parse(req.query);
        const range = await stats.resolve(q.period, q.from, q.to);
        reply.header("cache-control", "no-cache");
        return fn(q.period, range, q.limit ?? 20);
      }),
    );

  statsRoute("summary", (p, r) => stats.summary(p, r));
  statsRoute("daily", (_p, r) => stats.daily(r));
  statsRoute("hourly", (_p, r) => stats.hourly(r));
  statsRoute("monthly", (_p, r) => stats.monthly(r));
  statsRoute("species", (_p, r, l) => stats.species(r, l));
  statsRoute("heatmap", (_p, r) => stats.heatmap(r));
  statsRoute("discoveries", (_p, r) => stats.discoveries(r));

  /* --------------------------------- Events --------------------------------- */

  const sseClientsByIp = new Map<string, number>();
  app.get(
    "/api/v1/events",
    limit(30),
    handle(async (req, reply) => {
      empty.parse(req.query);
      const ip = ctx.clientIp(req);
      if (events.clientCount >= cfg.maxEventClients || (sseClientsByIp.get(ip) ?? 0) >= 6) {
        throw new UpstreamError(503, "too many event clients", 30);
      }
      sseClientsByIp.set(ip, (sseClientsByIp.get(ip) ?? 0) + 1);
      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        ...(reply.getHeaders() as Record<string, string>),
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
        connection: "keep-alive",
      });
      const write = (event: string, payload: unknown) => {
        raw.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      };
      raw.write("retry: 5000\n\n");
      write("status", ctx.status());
      if (events.currentPending.length) write("pending", { entries: events.currentPending, at: isoWithOffset(new Date(), cfg.timezone) });
      const unsubscribe = events.subscribe(write);
      const heartbeat = setInterval(() => raw.write(`: ping ${Date.now()}\n\n`), 20_000);
      // Bounded connection lifetime; the browser reconnects automatically.
      const maxLife = setTimeout(() => raw.end(), 60 * 60_000);
      const cleanup = () => {
        clearInterval(heartbeat);
        clearTimeout(maxLife);
        unsubscribe();
        const n = (sseClientsByIp.get(ip) ?? 1) - 1;
        if (n <= 0) sseClientsByIp.delete(ip);
        else sseClientsByIp.set(ip, n);
      };
      req.raw.once("close", cleanup);
    }),
  );

  /* ---------------------------------- Live ---------------------------------- */

  app.get(
    "/api/v1/live/sources",
    limit(rl.general),
    handle(async (req, reply) => {
      empty.parse(req.query);
      noStore(reply);
      return live.listSources();
    }),
  );

  app.post(
    "/api/v1/live/sessions",
    { ...limit(rl.liveCreate), bodyLimit: 1024 },
    handle(async (req, reply) => {
      empty.parse(req.query);
      ctx.assertSameOrigin(req);
      if (!req.headers["content-type"]?.startsWith("application/json")) throw new BadRequestError("content type");
      const body = createLiveSessionBodySchema.parse(req.body);
      const session = await live.createSession(body.sourceId, ctx.clientIp(req));
      noStore(reply);
      return reply.code(201).send(session);
    }),
  );

  const sessionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{20,40}$/);

  app.delete<{ Params: { id: string } }>(
    "/api/v1/live/sessions/:id",
    limit(rl.general),
    handle(async (req, reply) => {
      empty.parse(req.query);
      ctx.assertSameOrigin(req);
      const id = sessionIdSchema.parse((req.params as { id: string }).id);
      live.release(id);
      noStore(reply);
      return reply.code(204).send();
    }),
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/live/:id/playlist.m3u8",
    limit(rl.liveSegments),
    handle(async (req, reply) => {
      empty.parse(req.query);
      const id = sessionIdSchema.parse((req.params as { id: string }).id);
      const text = await live.playlist(id);
      reply.header("content-type", "application/vnd.apple.mpegurl");
      reply.header("cache-control", "no-store, no-transform");
      return reply.send(text);
    }),
  );

  app.get<{ Params: { id: string; file: string } }>(
    "/api/v1/live/:id/segments/:file",
    limit(rl.liveSegments),
    handle(async (req, reply) => {
      empty.parse(req.query);
      const params = req.params as { id: string; file: string };
      const id = sessionIdSchema.parse(params.id);
      const file = await live.file(id, params.file);
      reply.header("content-type", file.contentType);
      reply.header("cache-control", "private, max-age=30, no-transform");
      return reply.send(file.body);
    }),
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/live/:id/level",
    limit(30),
    handle(async (req, reply) => {
      empty.parse(req.query);
      const id = sessionIdSchema.parse((req.params as { id: string }).id);
      live.touch(id);
      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        ...(reply.getHeaders() as Record<string, string>),
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
        connection: "keep-alive",
      });
      let last = 0;
      const unsubscribe = live.subscribeLevel(id, (level, clipping) => {
        const now = Date.now();
        if (now - last < 100) return; // at most 10 updates per second per visitor
        last = now;
        raw.write(`event: level\ndata: {"level":${level},"clipping":${clipping}}\n\n`);
      });
      const heartbeat = setInterval(() => {
        try {
          live.touch(id);
          raw.write(`: ping\n\n`);
        } catch {
          raw.end();
        }
      }, 15_000);
      req.raw.once("close", () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    }),
  );

  /* Anything else under /api is not found (no generic proxy exists). */
  app.all("/api/*", async (_req, reply) => sendError(reply, new UpstreamError(404, "not found")));
  app.all("/api", async (_req, reply) => sendError(reply, new UpstreamError(404, "not found")));
}

export type StatusFn = () => Status;
