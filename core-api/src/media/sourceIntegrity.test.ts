/// <reference types="bun-types" />
// Run with: bun test
import { describe, expect, test } from "bun:test";
import {
  analyzeSourceIntegrity,
  extractC2paSignature,
  extractGps,
} from "./sourceIntegrity";

describe("analyzeSourceIntegrity — missing EXIF (§6.5: inconclusive, not suspicious)", () => {
  test("no EXIF data at all is inconclusive, not tampered", () => {
    const result = analyzeSourceIntegrity(null);
    expect(result.isTampered).toBe(false);
    expect(result.flags).toContain("missing_exif");
    expect(result.integrityScore).toBe(0.5);
  });

  test("an empty EXIF object is treated the same as null", () => {
    const result = analyzeSourceIntegrity({});
    expect(result.flags).toContain("missing_exif");
    expect(result.isTampered).toBe(false);
  });

  test("missing EXIF plus a C2PA marker scores slightly higher", () => {
    const result = analyzeSourceIntegrity(null, { c2paSignature: "c2pa:jumb:abcd" });
    expect(result.integrityScore).toBe(0.58);
    expect(result.c2paPresent).toBe(true);
  });
});

describe("analyzeSourceIntegrity — editing software detection", () => {
  test("flags known editing tools and lowers the score", () => {
    const result = analyzeSourceIntegrity({ Software: "Adobe Photoshop 25.0" });
    expect(result.isTampered).toBe(true);
    expect(result.flags).toContain("software_detected");
    expect(result.integrityScore).toBe(0.35);
  });

  test("is case-insensitive", () => {
    const result = analyzeSourceIntegrity({ Software: "GIMP 2.10" });
    expect(result.isTampered).toBe(true);
  });

  test("an unrecognised software string is not flagged as tampering", () => {
    const result = analyzeSourceIntegrity({ Software: "MyCameraFirmware 1.2" });
    expect(result.isTampered).toBe(false);
    expect(result.flags).not.toContain("software_detected");
  });

  test("plain camera EXIF (no Software field) stays at the high baseline score", () => {
    const result = analyzeSourceIntegrity({ Make: "Canon", Model: "EOS 90D" });
    expect(result.isTampered).toBe(false);
    expect(result.integrityScore).toBe(0.95);
    expect(result.deviceFingerprint).toBe("EOS 90D");
  });
});

describe("analyzeSourceIntegrity — GPS and C2PA bumps", () => {
  test("GPS presence nudges the score up when not already tampered", () => {
    const withoutGps = analyzeSourceIntegrity({ Make: "Canon" });
    const withGps = analyzeSourceIntegrity(
      { Make: "Canon" },
      { gpsData: { latitude: 1, longitude: 1, altitude: null, source: "exif" } }
    );
    expect(withGps.integrityScore).toBeGreaterThan(withoutGps.integrityScore);
    expect(withGps.flags).toContain("gps_present");
  });

  test("a tampered image does not get its score boosted back up by GPS/C2PA", () => {
    const result = analyzeSourceIntegrity(
      { Software: "Adobe Photoshop" },
      {
        gpsData: { latitude: 1, longitude: 1, altitude: null, source: "exif" },
        c2paSignature: "c2pa:jumb:abcd",
      }
    );
    expect(result.integrityScore).toBe(0.35);
  });

  test("integrityScore is always clamped to at most 1", () => {
    const result = analyzeSourceIntegrity(
      { Make: "Canon" },
      {
        gpsData: { latitude: 1, longitude: 1, altitude: null, source: "exif" },
        c2paSignature: "c2pa:jumb:abcd",
      }
    );
    expect(result.integrityScore).toBeLessThanOrEqual(1);
  });
});

describe("extractGps", () => {
  test("returns null when there is no EXIF data", () => {
    expect(extractGps(null)).toBeNull();
  });

  test("extracts a valid lat/lon pair", () => {
    const gps = extractGps({ latitude: 24.86, longitude: 67.0 });
    expect(gps).toEqual({ latitude: 24.86, longitude: 67.0, altitude: null, source: "exif" });
  });

  test("rejects out-of-range coordinates instead of trusting bad data", () => {
    expect(extractGps({ latitude: 200, longitude: 67.0 })).toBeNull();
    expect(extractGps({ latitude: 24.86, longitude: -200 })).toBeNull();
  });

  test("returns null when only one of lat/lon is present", () => {
    expect(extractGps({ latitude: 24.86 })).toBeNull();
  });
});

describe("extractC2paSignature", () => {
  test("returns null for a plain buffer with no C2PA markers", () => {
    const buf = Buffer.from("just some plain bytes, nothing special here");
    expect(extractC2paSignature(buf)).toBeNull();
  });

  test("detects a c2pa marker and returns a stable, prefixed digest", () => {
    const buf = Buffer.from("....c2pa....some content credentials data....");
    const sig = extractC2paSignature(buf);
    expect(sig).not.toBeNull();
    expect(sig).toMatch(/^c2pa:c2pa:[0-9a-f]{32}$/);
  });

  test("is deterministic for the same input", () => {
    const buf = Buffer.from("marker jumb payload here");
    expect(extractC2paSignature(buf)).toBe(extractC2paSignature(buf));
  });
});
