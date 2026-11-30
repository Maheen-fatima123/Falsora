/// <reference types="bun-types" />
// Run with: bun test
import { describe, expect, test } from "bun:test";
import sharp from "sharp";
import { measureFrame } from "../media/frameQuality";
import {
  assessQuality,
  QUALITY_RULES,
  STALE_MS,
  StreamQualityMonitor,
  type QualityMetrics,
} from "./streamQuality";

const good: QualityMetrics = {
  fps: 30,
  width: 1280,
  height: 720,
  latencyMs: 40,
  bitrateKbps: 1500,
  packetLossPct: 0,
  brightness: 120,
  contrast: 50,
  sharpness: 300,
};
const none = Object.fromEntries(Object.keys(good).map((k) => [k, null])) as unknown as QualityMetrics;
const codes = (m: QualityMetrics) => assessQuality(m).issues.map((i) => i.code);

describe("assessQuality", () => {
  test("a healthy stream is GOOD with a full score", () => {
    expect(assessQuality(good)).toEqual({ score: 100, level: "GOOD", qualityOk: true, issues: [] });
  });

  test("unavailable metrics are ignored, not treated as zero", () => {
    expect(assessQuality(none).level).toBe("GOOD");
  });

  const cases: [string, Partial<QualityMetrics>, Partial<QualityMetrics>][] = [
    ["LOW_FPS", { fps: 12 }, { fps: 3 }],
    ["LOW_RESOLUTION", { width: 480, height: 360 }, { width: 160, height: 120 }],
    ["HIGH_LATENCY", { latencyMs: 400 }, { latencyMs: 900 }],
    ["LOW_BITRATE", { bitrateKbps: 300 }, { bitrateKbps: 50 }],
    ["PACKET_LOSS", { packetLossPct: 4 }, { packetLossPct: 20 }],
    ["TOO_DARK", { brightness: 55 }, { brightness: 10 }],
    ["TOO_BRIGHT", { brightness: 210 }, { brightness: 250 }],
    ["LOW_CONTRAST", { contrast: 18 }, { contrast: 2 }],
    ["BLURRY", { sharpness: 40 }, { sharpness: 5 }],
  ];
  test.each(cases)("%s: fair then poor", (code, fair, poor) => {
    const f = assessQuality({ ...good, ...fair });
    expect([f.level, f.qualityOk, codes({ ...good, ...fair })]).toEqual(["FAIR", true, [code]]);
    const p = assessQuality({ ...good, ...poor });
    expect([p.level, p.qualityOk, codes({ ...good, ...poor })]).toEqual(["POOR", false, [code]]);
    expect(p.score).toBeLessThan(f.score);
  });

  test("every rule is covered above", () => {
    expect(QUALITY_RULES.map((r) => r.code).sort()).toEqual(cases.map((c) => c[0]).sort());
  });

  test("the score never goes below zero", () => {
    expect(assessQuality({ ...good, fps: 1, latencyMs: 5000, brightness: 2, sharpness: 0 }).score).toBe(0);
  });
});

describe("StreamQualityMonitor", () => {
  const ok = assessQuality(good);
  const bad = assessQuality({ ...good, fps: 1 });

  test("alerts once, only after three poor samples in a row", () => {
    const m = new StreamQualityMonitor();
    const alerts = [bad, bad, ok, bad, bad, bad, bad, bad].map(
      (a, i) => m.push(a, i * 2000).justDegraded
    );
    expect(alerts).toEqual([false, false, false, false, false, true, false, false]);
  });

  test("recovers after three good samples and can alert again", () => {
    const m = new StreamQualityMonitor();
    const states = [bad, bad, bad, ok, ok, ok, bad, bad, bad].map((a, i) => m.push(a, i * 2000));
    expect(states.map((s) => s.degraded)).toEqual([false, false, true, true, true, false, false, false, true]);
    expect(states[8]!.justDegraded).toBe(true);
  });

  test("a gap breaks the streak", () => {
    const m = new StreamQualityMonitor();
    m.push(bad, 0);
    m.push(bad, 2000);
    expect(m.push(bad, 2000 + STALE_MS + 1).justDegraded).toBe(false);
  });

  test("qualityOk follows the latest sample and expires", () => {
    const m = new StreamQualityMonitor();
    expect(m.qualityOk(0)).toBe(true);
    m.push(bad, 0);
    expect(m.qualityOk(1000)).toBe(false);
    expect(m.qualityOk(STALE_MS + 1)).toBe(true);
  });
});

describe("measureFrame", () => {
  const checker = () => {
    const px = Buffer.alloc(640 * 480);
    for (let i = 0; i < px.length; i++) {
      px[i] = ((i % 640 >> 4) + (Math.floor(i / 640) >> 4)) % 2 ? 190 : 70;
    }
    return sharp(px, { raw: { width: 640, height: 480, channels: 1 } });
  };
  const flat = (v: number) =>
    sharp({ create: { width: 640, height: 480, channels: 3, background: { r: v, g: v, b: v } } })
      .jpeg()
      .toBuffer();

  test("brightness and contrast of flat images", async () => {
    const dark = await measureFrame(await flat(10));
    expect(Math.abs(dark.brightness - 10)).toBeLessThan(3);
    expect(dark.contrast).toBeLessThan(2);
    expect((await measureFrame(await flat(245))).brightness).toBeGreaterThan(240);
  });

  test("blurring lowers sharpness enough to be reported", async () => {
    const sharpImg = await measureFrame(await checker().jpeg().toBuffer());
    const blurred = await measureFrame(await checker().blur(12).jpeg().toBuffer());
    expect(codes({ ...none, ...sharpImg })).not.toContain("BLURRY");
    expect(codes({ ...none, ...blurred })).toContain("BLURRY");
  });

  test("the same picture scores alike at different sizes", async () => {
    const big = await measureFrame(await checker().jpeg({ quality: 95 }).toBuffer());
    const small = await measureFrame(await checker().resize(320).jpeg({ quality: 95 }).toBuffer());
    expect(Math.abs(big.sharpness - small.sharpness) / big.sharpness).toBeLessThan(0.3);
  });

  test("rejects bytes that are not an image", async () => {
    expect(measureFrame(Buffer.from("not an image"))).rejects.toThrow();
  });
});
