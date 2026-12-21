import { describe, expect, it } from "vitest";
import { computeSpectrogram, fft } from "./clipSpectrogram";

describe("fft", () => {
  it("puts a pure tone in the right bin", () => {
    const n = 256;
    const re = new Float32Array(n);
    const im = new Float32Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.sin((2 * Math.PI * 16 * i) / n);
    fft(re, im);
    const mags = Array.from({ length: n / 2 }, (_, k) => Math.hypot(re[k]!, im[k]!));
    expect(mags.indexOf(Math.max(...mags))).toBe(16);
  });
});

describe("computeSpectrogram", () => {
  const sr = 48_000;
  // 2 s of quiet noise with a 3 kHz "call" in the middle second.
  const samples = new Float32Array(sr * 2);
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.02;
  for (let i = 0; i < samples.length; i++) {
    const call = i > sr * 0.5 && i < sr * 1.5 ? 0.5 * Math.sin((2 * Math.PI * 3000 * i) / sr) : 0;
    samples[i] = noise() + call;
  }
  const spec = computeSpectrogram(samples, sr, { columns: 40, rows: 48, maxHz: 12_000 });

  it("has the requested shape", () => {
    expect(spec.data.length).toBe(40 * 48);
    expect(spec.duration).toBeCloseTo(2, 5);
  });

  it("shows the call bright at ~3 kHz and the background dark", () => {
    const row = Math.floor((3000 / 12_000) * 48);
    const at = (c: number, r: number) => spec.data[c * 48 + r]!;
    // Middle column, call frequency (allow one row either side).
    expect(Math.max(at(20, row - 1), at(20, row), at(20, row + 1))).toBeGreaterThan(200);
    // Before the call starts and far from 3 kHz: near black.
    expect(at(2, row)).toBeLessThan(80);
    expect(at(20, 40)).toBeLessThan(80);
  });
});
