import type { FastifyInstance } from "fastify";
import { buildApp, type AppContext } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { startMockBirdnet, type MockBirdnet, type MockOptions } from "../src/mock/mock-birdnet.js";
import { syntheticAdts } from "../src/mock/media.js";

export interface TestEnv {
  mock: MockBirdnet;
  app: FastifyInstance;
  ctx: AppContext;
  close(): Promise<void>;
}

/** Mock defaults for tests: no automatic detections, fast cold-image retry, synthetic live audio. */
export async function startMock(opts: MockOptions = {}): Promise<MockBirdnet> {
  return startMockBirdnet(0, {
    autoEmit: false,
    imageRetryAfterSeconds: 1,
    clipDelayMs: 0,
    sseConnectsPerMinute: 0,
    hlsAudio: syntheticAdts(93 * 10),
    ...opts,
  });
}

export async function startGateway(
  opts: { env?: Record<string, string>; mock?: MockOptions; mockInstance?: MockBirdnet; background?: boolean; webDist?: string } = {},
): Promise<TestEnv> {
  const mock = opts.mockInstance ?? (await startMock(opts.mock));
  const cfg = loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    BIRDNET_BASE_URL: mock.url,
    APP_TIMEZONE: "Europe/Oslo",
    ENABLE_DESCRIPTIONS: "false",
    CACHE_TTL_SECONDS: "5",
    ...opts.env,
  });
  let built: Awaited<ReturnType<typeof buildApp>>;
  try {
    built = await buildApp(cfg, {
      webDist: opts.webDist ?? "/nonexistent/birdnet-companion-web-dist",
      background: opts.background ?? false,
    });
    await built.app.ready();
  } catch (err) {
    if (!opts.mockInstance) await mock.close();
    throw err;
  }
  const { app, ctx } = built;
  return {
    mock,
    app,
    ctx,
    async close() {
      await app.close();
      if (!opts.mockInstance) await mock.close();
    },
  };
}

export async function waitFor<T>(fn: () => T | undefined | false | Promise<T | undefined | false>, timeoutMs = 10_000, label = "condition"): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** Wait until the gateway has fetched both species dictionaries (background mode). */
export async function waitForDictionaries(env: TestEnv) {
  await waitFor(
    () =>
      env.mock.requests.some((r) => r.path === "/api/v2/species/dictionary/en") &&
      env.mock.requests.some((r) => r.path === "/api/v2/species/dictionary/nb"),
    10_000,
    "dictionaries",
  );
  // Let the gateway finish parsing the second response.
  await new Promise((r) => setTimeout(r, 150));
}

/** Station-local date key. */
export function osloDate(offsetDays = 0, now = Date.now()): string {
  const d = new Date(now + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Oslo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** Recursively collect all object keys in a JSON value. */
export function allKeys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) allKeys(x, out);
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      allKeys(x, out);
    }
  }
  return out;
}

export const FORBIDDEN_DETECTION_KEYS = ["clipName", "comments", "source", "latitude", "longitude", "sourceID", "birdImage"];
