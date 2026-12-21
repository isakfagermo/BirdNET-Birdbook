import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { allKeys, FORBIDDEN_DETECTION_KEYS, startGateway, waitFor, waitForDictionaries, type TestEnv } from "./helpers.js";

interface Frame {
  event: string;
  data: unknown;
}

/** Minimal SSE reader for tests. */
async function openEvents(url: string) {
  const ac = new AbortController();
  const res = await fetch(url, { headers: { accept: "text/event-stream" }, signal: ac.signal });
  const frames: Frame[] = [];
  const raw: string[] = [];
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  void (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        const text = decoder.decode(value, { stream: true });
        raw.push(text);
        buf += text;
        let idx: number;
        while ((idx = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          let event = "message";
          const data: string[] = [];
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            else if (line.startsWith("data:")) data.push(line.slice(5).trim());
          }
          if (data.length) frames.push({ event, data: JSON.parse(data.join("\n")) });
        }
      }
    } catch {
      /* aborted */
    }
  })();
  return { res, frames, raw, close: () => ac.abort() };
}

describe("realtime events relay", () => {
  let env: TestEnv;
  let base: string;

  beforeAll(async () => {
    env = await startGateway({ background: true });
    await env.app.listen({ host: "127.0.0.1", port: 0 });
    const addr = env.app.server.address();
    base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
    await waitForDictionaries(env);
    await waitFor(() => env.mock.sseClientCount() >= 1 && env.ctx.events.connected, 10_000, "gateway upstream SSE");
  });
  afterAll(async () => {
    await env.close();
  });

  it("relays detections without coordinates, source ids or clip names", async () => {
    const sse = await openEvents(`${base}/api/v1/events`);
    try {
      expect(sse.res.status).toBe(200);
      expect(sse.res.headers.get("content-type")).toContain("text/event-stream");
      expect(sse.res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      await waitFor(() => sse.frames.some((f) => f.event === "status"), 5000, "status frame");

      const d = env.mock.emitDetection({ sci: "Erithacus rubecula", withClip: true, comment: "secret operator note" });
      const frame = await waitFor(() => sse.frames.find((f) => f.event === "detection"), 10_000, "detection frame");
      const det = frame.data as Record<string, unknown>;
      expect(det.id).toBe(String(d.id));
      expect(det.speciesId).toBe("erithacus-rubecula");
      expect(det.names).toEqual({ en: "European Robin", nb: "Rødstrupe" });
      expect(det.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
      const keys = allKeys(det);
      for (const k of FORBIDDEN_DETECTION_KEYS) expect(keys.has(k), k).toBe(false);

      const all = sse.raw.join("");
      expect(all).not.toMatch(/latitude|longitude|59\.91|10\.75|rtsp_|clipName|secret operator note|birdImage/);

      // De-duplicated by id.
      const n = sse.frames.filter((f) => f.event === "detection").length;
      await new Promise((r) => setTimeout(r, 200));
      expect(sse.frames.filter((f) => f.event === "detection").length).toBe(n);
    } finally {
      sse.close();
    }
  });

  it("relays pending snapshots without source fields", async () => {
    const sse = await openEvents(`${base}/api/v1/events`);
    try {
      await waitFor(() => sse.frames.some((f) => f.event === "status"), 5000, "status frame");
      env.mock.emitPending([{ sci: "Turdus merula", status: "active" }]);
      const frame = await waitFor(() => sse.frames.find((f) => f.event === "pending"), 10_000, "pending frame");
      const p = frame.data as { entries: Array<Record<string, unknown>> };
      expect(p.entries).toEqual([
        { speciesId: "turdus-merula", scientificName: "Turdus merula", names: { en: "Eurasian Blackbird", nb: "Svarttrost" }, status: "active" },
      ]);
      expect(sse.raw.join("")).not.toMatch(/sourceID|rtsp_|thumbnail|modelContributions/);
    } finally {
      sse.close();
    }
  });

  it("the REST record of a relayed detection is consistent", async () => {
    const d = env.mock.emitDetection({ sci: "Pyrrhula pyrrhula", withClip: true });
    const res = await fetch(`${base}/api/v1/detections/${d.id}`);
    const det = (await res.json()) as Record<string, unknown>;
    expect(det.scientificName).toBe("Pyrrhula pyrrhula");
    expect(det.recordingStatus).toBe("available");
  });
});
