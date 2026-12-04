/**
 * Module 6.4 — Image fingerprinting & near-duplicate detection.
 * SHA-256 (exact) + dHash + DCT pHash + Hamming near-dup + DuplicateMatch writes.
 */
import crypto from "node:crypto";
import sharp from "sharp";
import { prisma } from "../db";

/** Bits that may differ for a 64-bit hash and still count as near-duplicate. */
export const NEAR_DUP_HAMMING_THRESHOLD = 10;

export type FingerprintHashes = {
  sha256: string;
  dhash: string | null;
  phash: string | null;
};

export type DuplicateHit = {
  fingerprintId: string;
  mediaId: string;
  sha256: string | null;
  dhash: string | null;
  phash: string | null;
  matchType: "EXACT_SHA256" | "NEAR_DUPLICATE_PHASH" | "NEAR_DUPLICATE_DHASH";
  hammingDistance: number;
  similarityScore: number;
  caseRef: {
    id: string;
    title: string;
    status: string;
    createdBy: string | null;
    createdAt: Date;
  } | null;
  mediaRef: {
    id: string;
    storageUrl: string;
    sourceMetadata: {
      exifJson: unknown;
      deviceFingerprint: string | null;
      integrityScore: number | null;
      c2paSignature: string | null;
      gpsData: unknown;
    } | null;
  } | null;
};

/** 64-bit difference hash (adjacent greyscale pixels). */
export async function computeDHash(imageBuffer: Buffer): Promise<string | null> {
  try {
    const { data } = await sharp(imageBuffer)
      .resize(9, 8, { fit: "fill" })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    let binaryHash = "";
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const left = data[row * 9 + col]!;
        const right = data[row * 9 + col + 1]!;
        binaryHash += left > right ? "1" : "0";
      }
    }
    return binaryToHex64(binaryHash);
  } catch {
    return null;
  }
}

/**
 * Real perceptual hash (pHash): 32×32 greyscale → 2D DCT → top-left 8×8
 * (skip DC) vs median → 64-bit hex. Distinct from dHash.
 */
export async function computePHash(imageBuffer: Buffer): Promise<string | null> {
  try {
    const size = 32;
    const { data } = await sharp(imageBuffer)
      .resize(size, size, { fit: "fill" })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const matrix: number[][] = [];
    for (let y = 0; y < size; y++) {
      const row: number[] = [];
      for (let x = 0; x < size; x++) {
        row.push(data[y * size + x]!);
      }
      matrix.push(row);
    }

    const dct = dct2D(matrix);
    const vals: number[] = [];
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        if (x === 0 && y === 0) continue; // skip DC
        vals.push(dct[y]![x]!);
      }
    }
    // 63 AC coeffs — pad to 64 by repeating median compare on last
    while (vals.length < 64) vals.push(vals[vals.length - 1] ?? 0);

    const sorted = [...vals].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;

    let binaryHash = "";
    for (let i = 0; i < 64; i++) {
      binaryHash += vals[i]! >= median ? "1" : "0";
    }
    return binaryToHex64(binaryHash);
  } catch {
    return null;
  }
}

export function getHammingDistance(hash1: string, hash2: string): number {
  if (!hash1 || !hash2 || hash1.length !== hash2.length) return 64;
  let distance = 0;
  for (let i = 0; i < hash1.length; i++) {
    const val1 = parseInt(hash1[i]!, 16);
    const val2 = parseInt(hash2[i]!, 16);
    let xor = val1 ^ val2;
    while (xor > 0) {
      distance += xor & 1;
      xor >>= 1;
    }
  }
  return distance;
}

export function similarityFromHamming(distance: number, bits = 64): number {
  return Math.max(0, Math.min(1, 1 - distance / bits));
}

export async function computeFingerprints(imageBuffer: Buffer): Promise<FingerprintHashes> {
  const sha256 = crypto.createHash("sha256").update(imageBuffer).digest("hex");
  const [dhash, phash] = await Promise.all([
    computeDHash(imageBuffer),
    computePHash(imageBuffer),
  ]);
  return { sha256, dhash, phash };
}

/**
 * Find best prior fingerprint: exact SHA first, else lowest Hamming on pHash/dHash
 * within NEAR_DUP_HAMMING_THRESHOLD.
 */
export async function findDuplicateHit(hashes: FingerprintHashes): Promise<DuplicateHit | null> {
  const exact = await prisma.mediaFingerprint.findFirst({
    where: { sha256: hashes.sha256 },
    include: {
      mediaRef: {
        include: {
          caseRef: true,
          sourceMetadata: true,
        },
      },
    },
  });

  if (exact?.mediaRef) {
    return {
      fingerprintId: exact.id,
      mediaId: exact.mediaId,
      sha256: exact.sha256,
      dhash: exact.dhash,
      phash: exact.phash,
      matchType: "EXACT_SHA256",
      hammingDistance: 0,
      similarityScore: 1,
      caseRef: exact.mediaRef.caseRef
        ? {
            id: exact.mediaRef.caseRef.id,
            title: exact.mediaRef.caseRef.title,
            status: exact.mediaRef.caseRef.status,
            createdBy: exact.mediaRef.caseRef.createdBy,
            createdAt: exact.mediaRef.caseRef.createdAt,
          }
        : null,
      mediaRef: {
        id: exact.mediaRef.id,
        storageUrl: exact.mediaRef.storageUrl,
        sourceMetadata: exact.mediaRef.sourceMetadata
          ? {
              exifJson: exact.mediaRef.sourceMetadata.exifJson,
              deviceFingerprint: exact.mediaRef.sourceMetadata.deviceFingerprint,
              integrityScore: exact.mediaRef.sourceMetadata.integrityScore,
              c2paSignature: exact.mediaRef.sourceMetadata.c2paSignature,
              gpsData: exact.mediaRef.sourceMetadata.gpsData,
            }
          : null,
      },
    };
  }

  if (!hashes.phash && !hashes.dhash) return null;

  // Candidate pool for Hamming near-dup (FYP-scale scan).
  const candidates = await prisma.mediaFingerprint.findMany({
    where: {
      OR: [
        ...(hashes.phash ? [{ NOT: { phash: null } }] : []),
        ...(hashes.dhash ? [{ NOT: { dhash: null } }] : []),
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 500,
    include: {
      mediaRef: {
        include: {
          caseRef: true,
          sourceMetadata: true,
        },
      },
    },
  });

  let best: {
    row: (typeof candidates)[number];
    distance: number;
    via: "phash" | "dhash";
  } | null = null;

  for (const row of candidates) {
    if (hashes.phash && row.phash) {
      const d = getHammingDistance(hashes.phash, row.phash);
      if (d <= NEAR_DUP_HAMMING_THRESHOLD && (!best || d < best.distance)) {
        best = { row, distance: d, via: "phash" };
      }
    }
    if (hashes.dhash && row.dhash) {
      const d = getHammingDistance(hashes.dhash, row.dhash);
      if (d <= NEAR_DUP_HAMMING_THRESHOLD && (!best || d < best.distance)) {
        best = { row, distance: d, via: "dhash" };
      }
    }
  }

  if (!best?.row.mediaRef) return null;

  const { row, distance, via } = best;
  return {
    fingerprintId: row.id,
    mediaId: row.mediaId,
    sha256: row.sha256,
    dhash: row.dhash,
    phash: row.phash,
    matchType: via === "phash" ? "NEAR_DUPLICATE_PHASH" : "NEAR_DUPLICATE_DHASH",
    hammingDistance: distance,
    similarityScore: similarityFromHamming(distance),
    caseRef: row.mediaRef.caseRef
      ? {
          id: row.mediaRef.caseRef.id,
          title: row.mediaRef.caseRef.title,
          status: row.mediaRef.caseRef.status,
          createdBy: row.mediaRef.caseRef.createdBy,
          createdAt: row.mediaRef.caseRef.createdAt,
        }
      : null,
    mediaRef: {
      id: row.mediaRef.id,
      storageUrl: row.mediaRef.storageUrl,
      sourceMetadata: row.mediaRef.sourceMetadata
        ? {
            exifJson: row.mediaRef.sourceMetadata.exifJson,
            deviceFingerprint: row.mediaRef.sourceMetadata.deviceFingerprint,
            integrityScore: row.mediaRef.sourceMetadata.integrityScore,
            c2paSignature: row.mediaRef.sourceMetadata.c2paSignature,
            gpsData: row.mediaRef.sourceMetadata.gpsData,
          }
        : null,
    },
  };
}

/** Persist a 6.4 DuplicateMatch edge between two media assets. */
export async function recordDuplicateMatch(opts: {
  mediaIdA: string;
  mediaIdB: string;
  similarityScore: number;
}): Promise<void> {
  if (opts.mediaIdA === opts.mediaIdB) return;
  try {
    await prisma.duplicateMatch.create({
      data: {
        mediaIdA: opts.mediaIdA,
        mediaIdB: opts.mediaIdB,
        similarityScore: opts.similarityScore,
      },
    });
  } catch (err) {
    console.warn("Failed to write DuplicateMatch:", err);
  }
}

function binaryToHex64(binaryHash: string): string {
  let hexHash = "";
  for (let i = 0; i < 64; i += 4) {
    hexHash += parseInt(binaryHash.substring(i, i + 4), 2).toString(16);
  }
  return hexHash;
}

/** Separable 2D DCT-II on an N×N matrix. */
function dct2D(matrix: number[][]): number[][] {
  const n = matrix.length;
  const rows: number[][] = matrix.map((row) => dct1D(row));
  const cols: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
  for (let x = 0; x < n; x++) {
    const col: number[] = [];
    for (let y = 0; y < n; y++) col.push(rows[y]![x]!);
    const transformed = dct1D(col);
    for (let y = 0; y < n; y++) cols[y]![x] = transformed[y]!;
  }
  return cols;
}

function dct1D(vector: number[]): number[] {
  const n = vector.length;
  const out = new Array<number>(n).fill(0);
  const factor = Math.PI / (2 * n);
  for (let k = 0; k < n; k++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += vector[i]! * Math.cos((2 * i + 1) * k * factor);
    }
    const ck = k === 0 ? Math.sqrt(1 / n) : Math.sqrt(2 / n);
    out[k] = ck * sum;
  }
  return out;
}
