import { describe, expect, it } from "vitest";
import { initialAnalyserHealth, isAllZero, stepAnalyserHealth, type AnalyserHealthState } from "./analyserHealth";

function run(samples: { allZero: boolean; advance?: boolean; paused?: boolean }[], stepMs = 200) {
  let s: AnalyserHealthState = initialAnalyserHealth();
  let now = 0;
  let media = 0;
  for (const x of samples) {
    now += stepMs;
    if (x.advance !== false && !x.paused) media += stepMs / 1000;
    s = stepAnalyserHealth(s, { now, mediaTime: media, paused: !!x.paused, allZero: x.allZero });
  }
  return s;
}

describe("zero-FFT analyser detection", () => {
  it("flags broken after more than 2 s of all-zero frames while playback advances", () => {
    expect(run(Array.from({ length: 10 }, () => ({ allZero: true }))).verdict).toBe("unknown");
    expect(run(Array.from({ length: 13 }, () => ({ allZero: true }))).verdict).toBe("broken");
  });

  it("does not count time while buffering or paused", () => {
    const stalled = Array.from({ length: 30 }, () => ({ allZero: true, advance: false }));
    expect(run(stalled).verdict).toBe("unknown");
    const paused = Array.from({ length: 30 }, () => ({ allZero: true, paused: true }));
    expect(run(paused).verdict).toBe("unknown");
  });

  it("reports works as soon as real data arrives and recovers from broken", () => {
    expect(run([{ allZero: true }, { allZero: false }]).verdict).toBe("works");
    const s = run([...Array.from({ length: 15 }, () => ({ allZero: true })), { allZero: false }]);
    expect(s.verdict).toBe("works");
    expect(s.zeroMs).toBe(0);
  });

  it("resets the zero counter on real data", () => {
    const s = run([
      ...Array.from({ length: 8 }, () => ({ allZero: true })),
      { allZero: false },
      ...Array.from({ length: 8 }, () => ({ allZero: true })),
    ]);
    expect(s.verdict).toBe("works");
  });

  it("isAllZero", () => {
    expect(isAllZero(new Uint8Array(8))).toBe(true);
    expect(isAllZero(Uint8Array.from([0, 0, 1]))).toBe(false);
    expect(isAllZero([])).toBe(true);
  });
});
