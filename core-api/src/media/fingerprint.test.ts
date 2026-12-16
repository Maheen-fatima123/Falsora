/// <reference types="bun-types" />
// Run with: bun test
import { describe, expect, test } from "bun:test";
import {
  computeDHash,
  computeFingerprints,
  computePHash,
  getHammingDistance,
  NEAR_DUP_HAMMING_THRESHOLD,
  similarityFromHamming,
} from "./fingerprint";

describe("getHammingDistance", () => {
  test("identical hashes are distance 0", () => {
    expect(getHammingDistance("abcdef1234567890", "abcdef1234567890")).toBe(0);
  });

  test("fully opposite nibbles give the max distance", () => {
    // 0000... vs ffff... — every bit flips
    const a = "0".repeat(16);
    const b = "f".repeat(16);
    expect(getHammingDistance(a, b)).toBe(64);
  });

  test("counts only the differing bits, not differing characters", () => {
    // '0' = 0000, '1' = 0001 -> exactly 1 bit differs
    expect(getHammingDistance("0000000000000000", "1000000000000000")).toBe(1);
  });

  test("mismatched lengths are treated as fully dissimilar", () => {
    expect(getHammingDistance("abcd", "abcdef")).toBe(64);
  });

  test("empty hashes are treated as fully dissimilar", () => {
    expect(getHammingDistance("", "")).toBe(64);
  });
});

describe("similarityFromHamming", () => {
  test("0 distance is 100% similar", () => {
    expect(similarityFromHamming(0)).toBe(1);
  });

  test("max distance (64 bits) is 0% similar", () => {
    expect(similarityFromHamming(64)).toBe(0);
  });

  test("is clamped to [0, 1] even for out-of-range input", () => {
    expect(similarityFromHamming(-10)).toBe(1);
    expect(similarityFromHamming(1000)).toBe(0);
  });

  test("the near-duplicate threshold still counts as fairly similar", () => {
    const sim = similarityFromHamming(NEAR_DUP_HAMMING_THRESHOLD);
    expect(sim).toBeGreaterThan(0.8);
  });
});

describe("computeDHash / computePHash", () => {
  async function solidPng(hex: string): Promise<Buffer> {
    const sharp = (await import("sharp")).default;
    return sharp({
      create: { width: 64, height: 64, channels: 3, background: hex },
    })
      .png()
      .toBuffer();
  }

  test("the same image always produces the same hash (deterministic)", async () => {
    const img = await solidPng("#336699");
    const [d1, d2] = await Promise.all([computeDHash(img), computeDHash(img)]);
    const [p1, p2] = await Promise.all([computePHash(img), computePHash(img)]);
    expect(d1).toBe(d2);
    expect(p1).toBe(p2);
  });

  test("hashes are 16 hex characters (64 bits)", async () => {
    const img = await solidPng("#aa2233");
    const dhash = await computeDHash(img);
    const phash = await computePHash(img);
    expect(dhash).toMatch(/^[0-9a-f]{16}$/);
    expect(phash).toMatch(/^[0-9a-f]{16}$/);
  });

  test("an undecodable buffer returns null instead of throwing", async () => {
    const garbage = Buffer.from("not an image");
    expect(await computeDHash(garbage)).toBeNull();
    expect(await computePHash(garbage)).toBeNull();
  });

  test("visually different images produce different pHashes", async () => {
    const dark = await solidPng("#000000");
    const light = await solidPng("#ffffff");
    const [ph1, ph2] = await Promise.all([computePHash(dark), computePHash(light)]);
    expect(ph1).not.toBe(ph2);
  });
});

describe("computeFingerprints", () => {
  test("sha256 changes with content, dhash/phash come back non-null for a real image", async () => {
    const sharp = (await import("sharp")).default;
    const imgA = await sharp({
      create: { width: 32, height: 32, channels: 3, background: "#123456" },
    })
      .png()
      .toBuffer();
    const imgB = await sharp({
      create: { width: 32, height: 32, channels: 3, background: "#654321" },
    })
      .png()
      .toBuffer();

    const fpA = await computeFingerprints(imgA);
    const fpB = await computeFingerprints(imgB);

    expect(fpA.sha256).toHaveLength(64);
    expect(fpA.sha256).not.toBe(fpB.sha256);
    expect(fpA.dhash).not.toBeNull();
    expect(fpA.phash).not.toBeNull();
  });
});
