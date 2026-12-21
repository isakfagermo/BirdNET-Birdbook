import Fastify, { LogController, type FastifyInstance, type FastifyRequest } from "fastify";
import rateLimit from "@fastify/rate-limit";
import type { Status } from "@companion/shared";
import type { AppConfig } from "./config/env.js";
import { BirdnetClient, paths } from "./upstream/client.js";
import { TtlCache } from "./utils/cache.js";
import { NameService } from "./services/names.js";
import { SpeciesRegistry } from "./services/species-registry.js";
import { DescriptionService } from "./services/descriptions.js";
import { DataService } from "./services/data.js";
import { StatisticsService } from "./services/statistics.js";
import { EventHub } from "./services/events.js";
import { ImageService } from "./services/images.js";
import { ClipAvailability } from "./services/clips.js";
import { LiveService } from "./services/live.js";
import { clientIp } from "./security/client-ip.js";
import { TrustedProxies } from "./security/trusted-proxies.js";
import { securityHeaders } from "./security/headers.js";
import { BadRequestError, sendError } from "./security/errors.js";
import { registerApiRoutes } from "./routes/api.js";
import { registerStatic } from "./routes/static.js";
import { isoWithOffset } from "./utils/time.js";
import type { ServiceContext } from "./services/context.js";

export interface AppContext {
  cfg: AppConfig;
  client: BirdnetClient;
  data: DataService;
  stats: StatisticsService;
  events: EventHub;
  live: LiveService;
  images: ImageService;
  clips: ClipAvailability;
  status(): Status;
  clientIp(req: FastifyRequest): string;
  assertSameOrigin(req: FastifyRequest): void;
}

export interface BuildOptions {
  webDist: string;
  /** Start background connections (SSE, dictionaries). Disabled in some tests. */
  background?: boolean;
}

export async function buildApp(cfg: AppConfig, opts: BuildOptions): Promise<{ app: FastifyInstance; ctx: AppContext }> {
  const app = Fastify({
    logger: {
      level: cfg.logLevel,
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          'req.headers["cf-connecting-ip"]',
          'req.headers["x-forwarded-for"]',
          'res.headers["set-cookie"]',
        ],
        censor: "[redacted]",
      },
      serializers: {
        // Never log query strings or session ids in URLs.
        req: (req) => ({ method: req.method, url: (req.url as string).split("?")[0]?.replace(/\/live\/[A-Za-z0-9_-]{20,40}\//, "/live/:id/") }),
      },
    },
    // We resolve client IPs ourselves from a trusted-proxy list.
    trustProxy: false,
    bodyLimit: 4096,
    routerOptions: { caseSensitive: true, ignoreTrailingSlash: false, maxParamLength: 120 },
    logController: new LogController({ disableRequestLogging: cfg.env === "production" }),
    connectionTimeout: 0,
    keepAliveTimeout: 65_000,
    requestIdHeader: false,
  });

  // IPs/CIDRs and, for a proxy container on a shared Docker network, host names (re-resolved every minute).
  const trust = new TrustedProxies(cfg.trustedProxies, app.log);
  trust.start();
  const ipOf = (req: FastifyRequest) => clientIp(req, trust.current);

  const client = new BirdnetClient(cfg.upstream, app.log);
  const cache = new TtlCache(3000);
  const names = new NameService(client, app.log);
  const registry = new SpeciesRegistry(client, app.log);
  const descriptions = new DescriptionService(cfg.features.descriptions, app.log);
  const clips = new ClipAvailability(client, app.log);
  const sctx: ServiceContext = { cfg, client, cache, names, registry, descriptions, clips, log: app.log };
  const data = new DataService(sctx);
  const stats = new StatisticsService(sctx, data);
  const events = new EventHub(sctx, data);
  const live = new LiveService(sctx);
  const images = new ImageService(client, app.log, cfg.imageCacheDir, cfg.upstream.baseUrl);

  const status = (): Status => {
    const now = Date.now();
    const ok = client.lastSuccessAt !== null && now - client.lastSuccessAt < 120_000;
    const failingNow = client.lastFailureAt !== null && (client.lastSuccessAt === null || client.lastFailureAt > client.lastSuccessAt);
    return {
      upstream: ok && !failingNow ? "ok" : ok ? "degraded" : "unavailable",
      realtime: events.connected ? "ok" : "unavailable",
      lastSuccessAt: client.lastSuccessAt ? isoWithOffset(new Date(client.lastSuccessAt), cfg.timezone) : null,
      serverTime: isoWithOffset(new Date(), cfg.timezone),
    };
  };

  const allowedOrigin = cfg.publicBaseUrl ? new URL(cfg.publicBaseUrl).origin : undefined;
  const assertSameOrigin = (req: FastifyRequest) => {
    const origin = req.headers.origin;
    if (!origin) return; // same-origin fetches from some browsers omit Origin on DELETE
    const host = req.headers.host;
    const ok = (allowedOrigin && origin === allowedOrigin) || (host && (origin === `https://${host}` || origin === `http://${host}`));
    if (!ok) throw new BadRequestError("cross-origin request");
  };

  const ctx: AppContext = {
    cfg,
    client,
    data,
    stats,
    events,
    live,
    images,
    clips,
    status,
    clientIp: ipOf,
    assertSameOrigin,
  };

  /* ---------------------------- Global hooks ---------------------------- */

  const applyHeaders = securityHeaders({ production: cfg.env === "production", hsts: cfg.hsts });
  app.addHook("onRequest", async (req, reply) => {
    applyHeaders(reply);
    // Only the methods the public API needs.
    if (!["GET", "HEAD", "POST", "DELETE"].includes(req.method)) {
      return reply.code(405).header("allow", "GET, HEAD, POST, DELETE").send({ error: { code: "method_not_allowed", message: "Method not allowed" } });
    }
  });

  await app.register(rateLimit, {
    global: true,
    max: cfg.rateLimits.general,
    timeWindow: "1 minute",
    keyGenerator: ipOf,
    cache: 20_000,
    // Static assets and the app shell are exempt; everything under /api is limited.
    allowList: (req) => !req.url.startsWith("/api/"),
    errorResponseBuilder: (_req, context) => ({
      statusCode: 429,
      error: { code: "rate_limited", message: "Too many requests" },
      retryAfter: Math.ceil(context.ttl / 1000),
    }),
    addHeadersOnExceeding: { "x-ratelimit-limit": false, "x-ratelimit-remaining": false, "x-ratelimit-reset": false },
    addHeaders: { "x-ratelimit-limit": false, "x-ratelimit-remaining": false, "x-ratelimit-reset": false, "retry-after": true },
  });

  app.setErrorHandler((err, req, reply) => {
    const e = err as { statusCode?: number };
    if (e.statusCode === 429) {
      return reply.code(429).header("cache-control", "no-store").send({ error: { code: "rate_limited", message: "Too many requests" } });
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.code(e.statusCode === 413 ? 413 : 400).send({ error: { code: "bad_request", message: "Invalid request" } });
    }
    req.log.error({ err: (err as Error).message }, "unhandled error");
    return sendError(reply, err);
  });

  // Process liveness for container health checks; never touches the upstream.
  app.get("/healthz", async (_req, reply) => reply.header("cache-control", "no-store").type("text/plain").send("ok"));

  await registerApiRoutes(app, ctx);
  await registerStatic(app, cfg, opts.webDist);

  /* ------------------------- Background services ------------------------- */

  let healthTimer: NodeJS.Timeout | undefined;
  let photoTimer: NodeJS.Timeout | undefined;
  if (opts.background !== false) {
    app.addHook("onReady", async () => {
      void names.start();
      // Pre-fetch photos for every species ever detected (and again every 6 h for
      // newcomers), so visitors don't wait for BirdNET-Go's first-time download.
      const warmPhotos = () =>
        data
          .lifetimeSpecies()
          .then((rows) => images.prewarm(rows.map((r) => r.scientific_name)))
          .catch(() => undefined);
      void warmPhotos();
      photoTimer = setInterval(warmPhotos, 6 * 60 * 60_000);
      photoTimer.unref();
      events.start();
      const ping = () =>
        client
          .getJson(paths.health(), undefined, { timeoutMs: 5000 })
          .catch(() => undefined)
          .finally(() => events.broadcastStatus(status()));
      void ping();
      healthTimer = setInterval(ping, 30_000);
      healthTimer.unref();
    });
  }
  app.addHook("onClose", async () => {
    trust.stop();
    if (healthTimer) clearInterval(healthTimer);
    if (photoTimer) clearInterval(photoTimer);
    events.stop();
    live.stop();
    names.stop();
  });

  return { app, ctx };
}
