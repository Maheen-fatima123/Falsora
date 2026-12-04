/**
 * Module 6.5 — Source integrity: EXIF heuristics, GPS extract, C2PA hint.
 */
import crypto from "node:crypto";
import exifr from "exifr";

export type GpsData = {
  latitude: number;
  longitude: number;
  altitude?: number | null;
  source: "exif";
};

export type SourceIntegrityResult = {
  integrityScore: number;
  deviceFingerprint: string;
  softwareFlag: string;
  isTampered: boolean;
  gpsData: GpsData | null;
  c2paSignature: string | null;
  c2paPresent: boolean;
  flags: string[];
};

/**
 * Parse EXIF (incl. GPS) from original image bytes.
 */
export async function parseExif(imageBuffer: Buffer): Promise<Record<string, unknown> | null> {
  try {
    const data = await exifr.parse(imageBuffer, {
      gps: true,
      exif: true,
      ifd0: true,
      translateKeys: true,
      translateValues: true,
      reviveValues: true,
    });
    if (!data || typeof data !== "object") return null;
    return data as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Pull lat/lon from exifr GPS fields when present. */
export function extractGps(exifData: Record<string, unknown> | null): GpsData | null {
  if (!exifData) return null;

  const lat = toNumber(
    exifData.latitude ?? exifData.GPSLatitude ?? exifData.gpsLatitude
  );
  const lon = toNumber(
    exifData.longitude ?? exifData.GPSLongitude ?? exifData.gpsLongitude
  );
  if (lat == null || lon == null) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;

  const altitude = toNumber(
    exifData.GPSAltitude ?? exifData.altitude ?? exifData.gpsAltitude
  );

  return {
    latitude: lat,
    longitude: lon,
    altitude: altitude ?? null,
    source: "exif",
  };
}

/**
 * Lightweight C2PA / Content Credentials detection (no native c2pa SDK).
 * Looks for JUMBF / c2pa / c2ma markers in the file and stores a stable digest.
 */
export function extractC2paSignature(imageBuffer: Buffer): string | null {
  const latin = imageBuffer.toString("latin1");
  const markers = ["c2pa", "c2ma", "jumb", "c2sh", "c2cs"] as const;
  let hitAt = -1;
  let hitMarker = "";
  for (const m of markers) {
    const idx = latin.indexOf(m);
    if (idx >= 0 && (hitAt < 0 || idx < hitAt)) {
      hitAt = idx;
      hitMarker = m;
    }
  }
  if (hitAt < 0) return null;

  const sliceStart = Math.max(0, hitAt - 16);
  const sliceEnd = Math.min(imageBuffer.length, hitAt + 4096);
  const digest = crypto
    .createHash("sha256")
    .update(imageBuffer.subarray(sliceStart, sliceEnd))
    .digest("hex")
    .slice(0, 32);

  return `c2pa:${hitMarker}:${digest}`;
}

/**
 * §6.5: missing EXIF = inconclusive (not auto-suspicious).
 * Editing software → lower score. GPS / C2PA presence bump confidence slightly.
 */
export function analyzeSourceIntegrity(
  exifData: Record<string, unknown> | null,
  opts?: { gpsData?: GpsData | null; c2paSignature?: string | null }
): SourceIntegrityResult {
  const gpsData = opts?.gpsData ?? extractGps(exifData);
  const c2paSignature = opts?.c2paSignature ?? null;
  const c2paPresent = Boolean(c2paSignature);
  const flags: string[] = [];

  if (!exifData || Object.keys(exifData).length === 0) {
    flags.push("missing_exif");
    if (c2paPresent) flags.push("c2pa_present");
    return {
      integrityScore: c2paPresent ? 0.58 : 0.5,
      deviceFingerprint: "Unknown — Metadata Not Present",
      softwareFlag: c2paPresent
        ? "No EXIF; Content Credentials (C2PA) marker detected"
        : "No EXIF metadata found (inconclusive — common on web/social images)",
      isTampered: false,
      gpsData: null,
      c2paSignature,
      c2paPresent,
      flags,
    };
  }

  const software = String(exifData.Software ?? "").toLowerCase();
  const model = String(
    exifData.Model ?? exifData.Make ?? "Standard Digital Camera"
  );
  let score = 0.95;
  let softwareFlag = "Original Camera Capture";
  let isTampered = false;

  const editingTools = [
    "photoshop",
    "gimp",
    "canva",
    "adobe",
    "lightroom",
    "paint.net",
    "snapseed",
    "facetune",
  ];
  for (const tool of editingTools) {
    if (software.includes(tool)) {
      score = 0.35;
      softwareFlag = `Post-processing Software Detected (${String(exifData.Software)})`;
      isTampered = true;
      flags.push("software_detected");
      break;
    }
  }

  if (gpsData) {
    flags.push("gps_present");
    if (!isTampered) score = Math.min(1, score + 0.03);
  } else {
    flags.push("gps_absent");
  }

  if (c2paPresent) {
    flags.push("c2pa_present");
    if (!isTampered) score = Math.min(1, score + 0.04);
    softwareFlag =
      softwareFlag === "Original Camera Capture"
        ? "Original Camera Capture + Content Credentials (C2PA)"
        : `${softwareFlag}; C2PA marker present`;
  } else {
    flags.push("c2pa_absent");
  }

  return {
    integrityScore: Math.round(score * 1000) / 1000,
    deviceFingerprint: model,
    softwareFlag,
    isTampered,
    gpsData,
    c2paSignature,
    c2paPresent,
    flags,
  };
}

/** Full 6.5 pass over original bytes. */
export async function analyzeImageSource(imageBuffer: Buffer): Promise<{
  exifData: Record<string, unknown> | null;
  integrity: SourceIntegrityResult;
}> {
  const exifData = await parseExif(imageBuffer);
  const gpsData = extractGps(exifData);
  const c2paSignature = extractC2paSignature(imageBuffer);
  const integrity = analyzeSourceIntegrity(exifData, { gpsData, c2paSignature });
  return { exifData, integrity };
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
