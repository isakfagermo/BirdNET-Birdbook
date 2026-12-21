import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "../src/utils/time.js";
import { allKeys, FORBIDDEN_DETECTION_KEYS, osloDate, startGateway, startMock, waitFor, type TestEnv } from "./helpers.js";
import type { MockBirdnet } from "../src/mock/mock-birdnet.js";

/** Every response from the gateway must carry these. */
function expectSecurityHeaders(headers: Record<string, unknown>) {
  const csp = String(headers["content-security-policy"] ?? "");
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("object-src 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  expect(headers["x-frame-options"]).toBe("DENY");
}

describe("gateway security", () => {
  let env: TestEnv;
  let mock: MockBirdnet;

  beforeAll(async () => {
    mock = await startMock();
    env = await startGateway({ mockInstance: mock, env: { ENABLE_RECORDINGS: "true" } });
  });
  afterAll(async () => {
    await env.close();
    await mock.close();
  });

  describe("no generic proxy", () => {
    const paths = [
      "/api/v2/settings",
      "/api/v2/detections",
      "/api/v1/../api/v2/settings",
      "/api/v1/..%2f..%2fapi/v2/settings",
      "/api/v1/%2e%2e/%2e%2e/api/v2/settings",
      "/api/v1/proxy/x",
      "/api/v1/proxy?url=http://169.254.169.254/",
      "/api/v1/settings",
      "/api/v1/system/info",
      "/api/v1/detections/1/review",
      "/api/v1/statistics/sources",
      "/api/v1/statistics/..%2f..%2fsettings",
      "/api/",
    ];
    for (const p of paths) {
      it(`GET ${p} -> 404 and never reaches a forbidden upstream route`, async () => {
        const res = await env.app.inject({ method: "GET", url: p });
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual({ error: { code: "not_found", message: "Not found" } });
        expect(res.body).not.toContain("canary");
        expectSecurityHeaders(res.headers);
      });
    }

    it("path-traversal in a species id is rejected before any upstream call", async () => {
      const before = mock.requests.length;
      for (const p of ["/api/v1/species/..%2Fsettings", "/api/v1/species/..%2F..%2Fsettings/image", "/api/v1/species/%2e%2e"]) {
        const res = await env.app.inject({ method: "GET", url: p });
        expect([400, 404]).toContain(res.statusCode);
        expect(res.body).not.toContain("canary");
      }
      expect(mock.requests.slice(before).filter((r) => /settings|\.\./.test(r.path))).toEqual([]);
    });

    it("GET /api (outside the /api/ namespace) -> 404", async () => {
      const res = await env.app.inject({ method: "GET", url: "/api" });
      expect(res.statusCode).toBe(404);
      expectSecurityHeaders(res.headers);
    });

    it("the mock saw no request to a forbidden upstream route", () => {
      expect(mock.forbiddenHits).toEqual([]);
    });
  });

  describe("methods", () => {
    for (const [method, url] of [
      ["PUT", "/api/v1/config"],
      ["PATCH", "/api/v1/detections"],
      ["PUT", "/api/v1/detections/1"],
      ["OPTIONS", "/api/v1/config"],
    ] as const) {
      it(`${method} ${url} -> 405`, async () => {
        const res = await env.app.inject({ method, url, payload: method === "OPTIONS" ? undefined : "{}" });
        expect(res.statusCode).toBe(405);
        expect(res.headers.allow).toBe("GET, HEAD, POST, DELETE");
        expectSecurityHeaders(res.headers);
      });
    }

    it("POST to a read-only route is not found (no handler)", async () => {
      const res = await env.app.inject({ method: "POST", url: "/api/v1/detections", payload: {} });
      expect(res.statusCode).toBe(404);
    });
  });

  describe("input validation", () => {
    const today = osloDate();
    const bad = [
      "/api/v1/config?foo=1",
      "/api/v1/dashboard/today?debug=true",
      "/api/v1/detections?foo=bar",
      "/api/v1/detections?pageSize=100000",
      "/api/v1/detections?pageSize=101",
      "/api/v1/detections?pageSize=0",
      "/api/v1/detections?page=0",
      "/api/v1/detections?page=1.5",
      "/api/v1/detections?date=2026-02-31",
      "/api/v1/detections?date=2026-2-1",
      "/api/v1/detections?date=today",
      `/api/v1/detections?from=${today}&to=${addDays(today, -1)}`,
      `/api/v1/detections?from=${today}`,
      "/api/v1/detections?minConfidence=2",
      "/api/v1/detections?minConfidence=-0.1",
      "/api/v1/detections?sort=random",
      `/api/v1/detections?species=${Array.from({ length: 11 }, (_, i) => `species-${i}`).join(",")}`,
      `/api/v1/detections?species=${"a".repeat(1200)}`,
      "/api/v1/detections?species=Parus%20major",
      "/api/v1/detections?species=parus-major&species=cyanistes-caeruleus",
      "/api/v1/detections?species=unknown-species",
      "/api/v1/statistics/summary?evil=1",
      "/api/v1/statistics/summary?period=decade",
      "/api/v1/statistics/daily?period=custom",
      "/api/v1/statistics/daily?period=custom&from=2026-02-30&to=2026-03-02",
      `/api/v1/statistics/daily?period=custom&from=${today}&to=${addDays(today, -3)}`,
      "/api/v1/statistics/species?limit=1000",
      "/api/v1/species?category=secret",
      "/api/v1/species/parus-major?x=1",
      "/api/v1/detections/1/spectrogram?size=xl",
      "/api/v1/detections/1/spectrogram?width=2000",
      "/api/v1/detections/1/audio?denoise=heavy",
    ];
    for (const url of bad) {
      it(`GET ${url} -> 400`, async () => {
        const res = await env.app.inject({ method: "GET", url });
        expect(res.statusCode).toBe(400);
        expect(res.json()).toEqual({ error: { code: "bad_request", message: "Invalid request parameters" } });
      });
    }

    it("malicious species ids are rejected and never reach upstream", async () => {
      const before = mock.requests.length;
      const ids = [
        "Parus%20major",
        "PARUS-MAJOR",
        "parus-major%00",
        "parus_major",
        "-parus",
        "%3Cscript%3Ealert(1)%3C%2Fscript%3E",
        "parus-major%0d%0aSet-Cookie:x=1",
        "a".repeat(97),
      ];
      for (const id of ids) {
        for (const suffix of ["", "/image"]) {
          const res = await env.app.inject({ method: "GET", url: `/api/v1/species/${id}${suffix}` });
          expect(res.statusCode, `${id}${suffix}`).toBeGreaterThanOrEqual(400);
          expect(res.statusCode, `${id}${suffix}`).toBeLessThan(500);
          expect(res.headers["set-cookie"]).toBeUndefined();
        }
      }
      const leaked = mock.requests.slice(before).filter((r) => /script|PARUS|%00|Set-Cookie|aaaaaaaa/i.test(decodeURIComponent(r.path + r.query)));
      expect(leaked).toEqual([]);
    });

    it("an over-long path parameter is rejected", async () => {
      const res = await env.app.inject({ method: "GET", url: `/api/v1/species/${"a".repeat(500)}` });
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      expect(res.statusCode).toBeLessThan(500);
    });

    for (const id of ["abc", "1e3", "-1", "0x10", "12.5", "1234567890123456789", "1%20OR%201=1", "%31"]) {
      it(`detection id "${id}" is rejected or not found without leaking`, async () => {
        for (const suffix of ["", "/audio", "/spectrogram"]) {
          const res = await env.app.inject({ method: "GET", url: `/api/v1/detections/${id}${suffix}` });
          if (id === "%31") {
            // "%31" decodes to "1": a valid but unknown id.
            expect([200, 404]).toContain(res.statusCode);
          } else {
            expect(res.statusCode, `${id}${suffix}`).toBe(400);
          }
        }
      });
    }

    it("unknown numeric detection id -> 404", async () => {
      const res = await env.app.inject({ method: "GET", url: "/api/v1/detections/999999999999" });
      expect(res.statusCode).toBe(404);
    });

    it("oversized POST bodies are refused", async () => {
      const res = await env.app.inject({
        method: "POST",
        url: "/api/v1/live/sessions",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ sourceId: "x".repeat(5000) }),
      });
      expect([400, 413]).toContain(res.statusCode);
    });
  });

  describe("species allow-list", () => {
    it("image of a species never detected here (but in the dictionary) -> 404 with no upstream image request", async () => {
      const res = await env.app.inject({ method: "GET", url: "/api/v1/species/strix-aluco/image" });
      expect(res.statusCode).toBe(404);
      const detail = await env.app.inject({ method: "GET", url: "/api/v1/species/strix-aluco" });
      expect(detail.statusCode).toBe(404);
      for (const id of ["bubo-bubo", "made-up-species", "dog-2"]) {
        expect((await env.app.inject({ method: "GET", url: `/api/v1/species/${id}/image` })).statusCode).toBe(404);
      }
      expect(mock.imageRequests.filter((n) => /strix|bubo|made|dog 2/i.test(n))).toEqual([]);
      expect(mock.requests.filter((r) => r.path.startsWith("/api/v2/media/image/") && /Strix|Bubo/.test(decodeURIComponent(r.path)))).toEqual([]);
    });

    it("image of a detected species is proxied (after BirdNET-Go's cold-cache 503) with safe headers", async () => {
      const res = await env.app.inject({ method: "GET", url: "/api/v1/species/parus-major/image" });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("image/png");
      expect(res.headers["set-cookie"]).toBeUndefined();
      expectSecurityHeaders(res.headers);
      expect(mock.imageRequests.filter((n) => n === "Parus major").length).toBe(2); // 503 then 200
      // Served from the gateway cache afterwards.
      await env.app.inject({ method: "GET", url: "/api/v1/species/parus-major/image" });
      expect(mock.imageRequests.filter((n) => n === "Parus major").length).toBe(2);
    });

    it("a sound class without image -> 404 (negative result cached)", async () => {
      const first = await env.app.inject({ method: "GET", url: "/api/v1/species/dog/image" });
      expect(first.statusCode).toBe(404);
      const n = mock.imageRequests.filter((x) => x === "Dog").length;
      await env.app.inject({ method: "GET", url: "/api/v1/species/dog/image" });
      expect(mock.imageRequests.filter((x) => x === "Dog").length).toBe(n);
    });
  });

  describe("data minimisation", () => {
    const leakPatterns = [/rtsp:\/\//, /192\.168\./, /59\.913/, /10\.752/, /latitude/, /longitude/, /clipName/, /comments/, /displayName/, /mock-canary/, /csrf/i];

    function expectNoLeaks(body: string) {
      for (const p of leakPatterns) expect(body, String(p)).not.toMatch(p);
    }

    it("detection JSON never contains clip names, comments or source info", async () => {
      // A generated detection with an operator comment, and a live one.
      const gen = mock.generator;
      let withComment: { id: number; date: string } | undefined;
      for (let k = addDays(gen.today, -1); !withComment && k >= gen.firstDay; k = addDays(k, -1)) {
        withComment = gen.generatedDay(k).find((d) => d.comment && d.hasClip);
      }
      expect(withComment).toBeDefined();
      const live = mock.emitDetection({ sci: "Erithacus rubecula", comment: "Private note from the operator", withClip: true });

      for (const id of [withComment!.id, live.id]) {
        const res = await env.app.inject({ method: "GET", url: `/api/v1/detections/${id}` });
        expect(res.statusCode).toBe(200);
        const keys = allKeys(res.json());
        for (const k of FORBIDDEN_DETECTION_KEYS) expect(keys.has(k), k).toBe(false);
        expectNoLeaks(res.body);
      }
      const list = await env.app.inject({ method: "GET", url: `/api/v1/detections?date=${withComment!.date}&pageSize=100` });
      expect(list.statusCode).toBe(200);
      for (const k of FORBIDDEN_DETECTION_KEYS) expect(allKeys(list.json()).has(k), k).toBe(false);
      expectNoLeaks(list.body);
    });

    it("dashboard, species detail and lists leak no coordinates or source data", async () => {
      mock.emitDetection({ sci: "Parus major", comment: "Another private note" });
      for (const url of ["/api/v1/dashboard/today", "/api/v1/species/parus-major", "/api/v1/species?category=all", "/api/v1/detections/latest", "/api/v1/statistics/species?period=30d"]) {
        const res = await env.app.inject({ method: "GET", url });
        expect(res.statusCode, url).toBe(200);
        expectNoLeaks(res.body);
      }
    });

    it("error responses are generic and carry no upstream detail", async () => {
      const res = await env.app.inject({ method: "GET", url: "/api/v1/detections/4242424242" });
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toMatch(/correlation_id|Detection not found|upstream|127\.0\.0\.1/);
    });

    it("no upstream cookies are passed to visitors", async () => {
      const res = await env.app.inject({ method: "GET", url: "/api/v1/config" });
      expect(res.headers["set-cookie"]).toBeUndefined();
    });
  });

  describe("security headers", () => {
    it("are present on API responses (success, error and 404)", async () => {
      for (const url of ["/api/v1/config", "/api/v1/detections?foo=1", "/api/v1/nope", "/manifest.webmanifest"]) {
        const res = await env.app.inject({ method: "GET", url });
        expectSecurityHeaders(res.headers);
      }
    });
  });
});

describe("static app shell", () => {
  let env: TestEnv | undefined;
  let startupError: unknown;
  let dir: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "companion-web-"));
    writeFileSync(join(dir, "index.html"), "<!doctype html><html lang=\"__APP_LANG__\"><title>__APP_NAME__</title><body>app</body></html>");
    writeFileSync(join(dir, "robots.txt"), "User-agent: *\nDisallow: /\n");
    try {
      env = await startGateway({ webDist: dir, env: { APP_NAME: `<script>alert("x")</script>` } });
    } catch (err) {
      startupError = err;
    }
  });
  afterAll(async () => {
    await env?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  // Regression: @fastify/static once registered its own GET /index.html and the gateway
  // failed to start with a real web build.
  it("the gateway starts when the web build contains index.html", () => {
    expect(startupError).toBeUndefined();
  });

  it("serves index.html with escaped branding and security headers", async (t) => {
    if (!env) return t.skip();
    const res = await env.app.inject({ method: "GET", url: "/" });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(res.body).not.toContain("<script>alert");
    expectSecurityHeaders(res.headers);
    const direct = await env.app.inject({ method: "GET", url: "/index.html" });
    expect(direct.body).not.toContain("__APP_NAME__");
  });

  it("serves deep links via the SPA fallback, but never for /api", async (t) => {
    if (!env) return t.skip();
    const deep = await env.app.inject({ method: "GET", url: "/species/parus-major" });
    expect(deep.statusCode).toBe(200);
    expect(deep.headers["content-type"]).toContain("text/html");
    expectSecurityHeaders(deep.headers);
    const api = await env.app.inject({ method: "GET", url: "/api/v1/unknown" });
    expect(api.statusCode).toBe(404);
    expect(api.headers["content-type"]).toContain("application/json");
  });

  it("serves static files with security headers and refuses traversal and dotfiles", async (t) => {
    if (!env) return t.skip();
    const robots = await env.app.inject({ method: "GET", url: "/robots.txt" });
    expect(robots.statusCode).toBe(200);
    expectSecurityHeaders(robots.headers);
    for (const url of ["/../package.json", "/%2e%2e/%2e%2e/etc/passwd", "/icons/..%2F..%2Fetc%2Fpasswd", "/.env", "/icons/evil.png"]) {
      const res = await env.app.inject({ method: "GET", url });
      // Either refused, or (for dot-segments the router normalises away, e.g. /etc/passwd)
      // answered with the app shell. Never a file from outside the web root.
      if (res.statusCode < 400) {
        expect(res.headers["content-type"], url).toContain("text/html");
        expect(res.body, url).toContain("<body>app</body>");
      }
      expect(res.body).not.toContain("root:");
    }
  });

  it("manifest reflects branding (HTML-special characters kept as data)", async () => {
    const plain = await startGateway({ env: { APP_NAME: `<script>alert("x")</script>` } });
    try {
      const res = await plain.app.inject({ method: "GET", url: "/manifest.webmanifest" });
      expect(res.statusCode).toBe(200);
      expect(res.json().name).toBe(`<script>alert("x")</script>`);
      expect(res.headers["content-type"]).toContain("application/manifest+json");
      expectSecurityHeaders(res.headers);
      const icon = await plain.app.inject({ method: "GET", url: "/icons/..%2F..%2Fpackage.json" });
      expect(icon.statusCode).toBe(404);
    } finally {
      await plain.close();
    }
  });
});

describe("rate limiting", () => {
  let mock: MockBirdnet;
  beforeAll(async () => {
    mock = await startMock();
  });
  afterAll(async () => {
    await mock.close();
  });

  it("returns 429 after the configured limit", async () => {
    const env = await startGateway({ mockInstance: mock, env: { RATE_LIMIT_GENERAL: "10" } });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 12; i++) codes.push((await env.app.inject({ method: "GET", url: "/api/v1/config" })).statusCode);
      expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
      expect(codes[10]).toBe(429);
      const res = await env.app.inject({ method: "GET", url: "/api/v1/config" });
      expect(res.json()).toEqual({ error: { code: "rate_limited", message: "Too many requests" } });
      expect(res.headers["retry-after"]).toBeDefined();
      expectSecurityHeaders(res.headers);
      // Static routes are exempt.
      expect((await env.app.inject({ method: "GET", url: "/manifest.webmanifest" })).statusCode).toBe(200);
    } finally {
      await env.close();
    }
  });

  it("ignores X-Forwarded-For / CF-Connecting-IP from an untrusted peer", async () => {
    const env = await startGateway({ mockInstance: mock, env: { RATE_LIMIT_GENERAL: "10", TRUSTED_PROXIES: "10.0.0.0/8" } });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 12; i++) {
        const res = await env.app.inject({
          method: "GET",
          url: "/api/v1/config",
          remoteAddress: "203.0.113.7",
          headers: { "x-forwarded-for": `198.51.100.${i}`, "cf-connecting-ip": `198.51.100.${i}` },
        });
        codes.push(res.statusCode);
      }
      expect(codes[10]).toBe(429);
    } finally {
      await env.close();
    }
  });

  it("uses CF-Connecting-IP when the peer is a trusted proxy", async () => {
    const env = await startGateway({ mockInstance: mock, env: { RATE_LIMIT_GENERAL: "10", TRUSTED_PROXIES: "10.0.0.0/8" } });
    try {
      for (let i = 0; i < 15; i++) {
        const res = await env.app.inject({ method: "GET", url: "/api/v1/config", remoteAddress: "10.1.2.3", headers: { "cf-connecting-ip": `198.51.100.${i}` } });
        expect(res.statusCode).toBe(200);
      }
      const codes: number[] = [];
      for (let i = 0; i < 11; i++) {
        codes.push((await env.app.inject({ method: "GET", url: "/api/v1/config", remoteAddress: "10.1.2.3", headers: { "cf-connecting-ip": "198.51.100.250" } })).statusCode);
      }
      expect(codes[10]).toBe(429);
    } finally {
      await env.close();
    }
  });
});

describe("upstream canaries", () => {
  it("background services only call allow-listed upstream routes", async () => {
    const env = await startGateway({ background: true });
    try {
      await waitFor(() => env.mock.requests.some((r) => r.path === "/api/v2/detections/stream"), 10_000, "SSE connect");
      await env.app.inject({ method: "GET", url: "/api/v1/dashboard/today" });
      await env.app.inject({ method: "GET", url: "/api/v1/statistics/summary?period=all" });
      expect(env.mock.forbiddenHits).toEqual([]);
      const allowed = /^\/api\/v2\/(health|app\/config|detections(\/recent|\/stream|\/\d+)?|audio\/\d+|spectrogram\/\d+|analytics\/(species\/(daily|summary|detections\/new)|time\/(daily|distribution\/hourly|heatmap))|species(\/stats|\/dictionary\/(en|nb))?|taxonomy\/tree\/[^/]+|media\/image\/[^/]+|media\/species-image\/info|streams\/(sources|audio-level|hls\/.+))$/;
      expect(env.mock.requests.filter((r) => !allowed.test(r.path)).map((r) => r.path)).toEqual([]);
    } finally {
      await env.close();
    }
  });
});
