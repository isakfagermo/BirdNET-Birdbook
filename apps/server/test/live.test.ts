import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startGateway, startMock, type TestEnv } from "./helpers.js";
import type { MockBirdnet } from "../src/mock/mock-birdnet.js";

const json = { "content-type": "application/json" };

describe("live audio", () => {
  let mock: MockBirdnet;
  let env: TestEnv;
  const seen: string[] = [];

  const inject = async (o: InjectOptions) => {
    const res = await env.app.inject(o);
    seen.push(JSON.stringify(res.headers), res.body);
    return res;
  };

  beforeAll(async () => {
    mock = await startMock();
    env = await startGateway({ mockInstance: mock, env: { ENABLE_LIVE_AUDIO: "true", RATE_LIMIT_LIVE_CREATE: "1000" } });
  });
  afterAll(async () => {
    await env.close();
    await mock.close();
  });

  it("lists auto-discovered sources with neutral names (no upstream names)", async () => {
    const res = await inject({ method: "GET", url: "/api/v1/live/sources" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.available).toBe(true);
    expect(body.sources).toEqual([{ id: "rtsp_d13dfe45", name: "Microphone" }]);
    expect(res.body).not.toContain("camera-1");
  });

  it("rejects session creation with a wrong content type", async () => {
    for (const [type, payload] of [
      ["text/plain", JSON.stringify({ sourceId: "rtsp_d13dfe45" })],
      ["application/x-www-form-urlencoded", "sourceId=rtsp_d13dfe45"],
    ]) {
      const res = await inject({ method: "POST", url: "/api/v1/live/sessions", headers: { "content-type": type! }, payload: payload! });
      expect(res.statusCode, type).toBe(400);
    }
    const none = await inject({ method: "POST", url: "/api/v1/live/sessions", payload: "" });
    expect(none.statusCode).toBe(400);
  });

  it("rejects cross-origin session creation", async () => {
    const res = await inject({
      method: "POST",
      url: "/api/v1/live/sessions",
      headers: { ...json, origin: "https://evil.example", host: "birds.example.org" },
      payload: { sourceId: "rtsp_d13dfe45" },
    });
    expect(res.statusCode).toBe(400);
    expect(mock.requests.some((r) => r.path.includes("/streams/hls/") && r.path.endsWith("/start"))).toBe(false);
  });

  it("rejects invalid bodies and unknown sources", async () => {
    for (const payload of [{}, { sourceId: "../../settings" }, { sourceId: "rtsp_d13dfe45", extra: 1 }, { sourceId: "x".repeat(65) }]) {
      const res = await inject({ method: "POST", url: "/api/v1/live/sessions", headers: json, payload });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
    const unknown = await inject({ method: "POST", url: "/api/v1/live/sessions", headers: json, payload: { sourceId: "audio_card_ffffffff" } });
    expect(unknown.statusCode).toBe(404);
  });

  it("creates a session, rewrites the playlist and proxies segments without exposing the upstream token", async () => {
    const res = await inject({
      method: "POST",
      url: "/api/v1/live/sessions",
      headers: { ...json, origin: "http://localhost:80", host: "localhost:80" },
      payload: { sourceId: "rtsp_d13dfe45" },
    });
    expect(res.statusCode).toBe(201);
    const session = res.json();
    expect(session.id).toMatch(/^[A-Za-z0-9_-]{20,40}$/);
    expect(session.playlistUrl).toBe(`/api/v1/live/${session.id}/playlist.m3u8`);
    expect(res.headers["cache-control"]).toBe("no-store");

    const tokens = mock.hlsTokens();
    expect(tokens).toHaveLength(1);
    // The upstream start used CSRF (the mock refuses without it) and the gateway's own session id.
    const start = mock.requests.find((r) => r.path === "/api/v2/streams/hls/rtsp_d13dfe45/start");
    expect(start?.method).toBe("POST");

    const pl = await inject({ method: "GET", url: session.playlistUrl });
    expect(pl.statusCode).toBe(200);
    expect(pl.headers["content-type"]).toBe("application/vnd.apple.mpegurl");
    expect(pl.headers["cache-control"]).toContain("no-store");
    const lines = pl.body.trim().split("\n");
    expect(lines[0]).toBe("#EXTM3U");
    expect(lines).toContain('#EXT-X-MAP:URI="segments/init.mp4"');
    const uris = lines.filter((l) => !l.startsWith("#"));
    expect(uris.length).toBeGreaterThanOrEqual(3);
    for (const u of uris) expect(u).toMatch(/^segments\/segment\d+\.m4s$/);
    expect(pl.body).not.toContain(tokens[0]);
    expect(pl.body).not.toMatch(/https?:|\/api\/v2|\.\./);

    const init = await inject({ method: "GET", url: `/api/v1/live/${session.id}/segments/init.mp4` });
    expect(init.statusCode).toBe(200);
    expect(init.headers["content-type"]).toBe("audio/mp4");
    expect(init.rawPayload.subarray(4, 8).toString("ascii")).toBe("ftyp");
    const seg = await inject({ method: "GET", url: `/api/v1/live/${session.id}/${uris.at(-1)}` });
    expect(seg.statusCode).toBe(200);
    expect(seg.rawPayload.includes(Buffer.from("moof"))).toBe(true);

    // Invalid segment names never reach upstream.
    const before = mock.requests.length;
    for (const f of ["segment01.m4s", "segment-1.m4s", "playlist.m3u8", "..%2Fplaylist.m3u8", "init.mp4%00", "segment1.ts", "SEGMENT1.m4s", "segment12345678901234567890.m4s", "%2e%2e"]) {
      const r = await inject({ method: "GET", url: `/api/v1/live/${session.id}/segments/${f}` });
      expect(r.statusCode, f).toBe(404);
    }
    expect(mock.requests.slice(before).filter((r) => r.path.includes("/streams/hls/t/"))).toEqual([]);

    // A second visitor shares the same upstream stream.
    const second = await inject({ method: "POST", url: "/api/v1/live/sessions", headers: json, payload: { sourceId: "rtsp_d13dfe45" } });
    expect(second.statusCode).toBe(201);
    expect(mock.requests.filter((r) => r.path.endsWith("/start")).length).toBe(1);

    // Ending the session makes its URLs unusable.
    const del = await inject({ method: "DELETE", url: `/api/v1/live/sessions/${session.id}` });
    expect(del.statusCode).toBe(204);
    expect((await inject({ method: "GET", url: session.playlistUrl })).statusCode).toBe(404);

    for (const text of seen) for (const t of mock.hlsTokens()) expect(text).not.toContain(t);
  });

  it("unknown or malformed session ids", async () => {
    expect((await inject({ method: "GET", url: `/api/v1/live/${"A".repeat(24)}/playlist.m3u8` })).statusCode).toBe(404);
    expect((await inject({ method: "GET", url: `/api/v1/live/${"A".repeat(24)}/segments/init.mp4` })).statusCode).toBe(404);
    expect((await inject({ method: "GET", url: "/api/v1/live/short/playlist.m3u8" })).statusCode).toBe(400);
    expect((await inject({ method: "GET", url: "/api/v1/live/..%2F..%2Fsettings/playlist.m3u8" })).statusCode).toBe(400);
  });

  it("the upstream token never appears in any gateway response", () => {
    expect(seen.length).toBeGreaterThan(10);
    for (const text of seen) for (const t of mock.hlsTokens()) expect(text).not.toContain(t);
  });
});

describe("live audio disabled", () => {
  it("returns 403 and never starts an upstream stream", async () => {
    const env = await startGateway();
    try {
      const sources = await env.app.inject({ method: "GET", url: "/api/v1/live/sources" });
      expect(sources.json()).toEqual({ available: false, reason: "disabled", sources: [] });
      const res = await env.app.inject({ method: "POST", url: "/api/v1/live/sessions", headers: json, payload: { sourceId: "rtsp_d13dfe45" } });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("feature_disabled");
      expect(env.mock.requests.some((r) => r.path.includes("/streams/"))).toBe(false);
    } finally {
      await env.close();
    }
  });

  it("reports upstream unavailability when BirdNET-Go has no live audio", async () => {
    const env = await startGateway({ mock: { hlsAudio: null }, env: { ENABLE_LIVE_AUDIO: "true", LIVE_SOURCES: "rtsp_d13dfe45=Garden" } });
    try {
      const sources = (await env.app.inject({ method: "GET", url: "/api/v1/live/sources" })).json();
      expect(sources).toEqual({ available: true, sources: [{ id: "rtsp_d13dfe45", name: "Garden" }] });
      const res = await env.app.inject({ method: "POST", url: "/api/v1/live/sessions", headers: json, payload: { sourceId: "rtsp_d13dfe45" } });
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe("live_unavailable");
    } finally {
      await env.close();
    }
  });
});
