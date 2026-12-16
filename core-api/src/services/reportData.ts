import crypto from "node:crypto";
import fs from "node:fs";
import sharp from "sharp";
import { prisma } from "../db";
import { computeAuditHash } from "../utils/audit";
import { accessModeForAuthorRole } from "../utils/caseAccess";
import { mediaFile, parseExplanationMeta } from "../utils/evidenceAssets";
import { analyzeSourceIntegrity } from "../utils/sourceIntegrity";
import { decisionReasons } from "./decisionRules";

/** Module 6.10 — everything a forensic report says, read from the database. */

export interface ReportImage {
  title: string;
  note: string;
  /** null when the file could not be read; the report says so. */
  image: { jpeg: Buffer; width: number; height: number } | null;
  sha256: string | null;
}

export interface ReportData {
  caseId: string;
  title: string;
  status: string;
  accessMode: string;
  createdAt: Date;
  submittedBy: string | null;
  verdict: string | null;
  /** null for a reviewer's decision, which is not a probability. */
  verdictConfidence: number | null;
  reviewed: boolean;
  trustScore: number | null;
  riskLevel: string | null;
  evidence: {
    fileName: string | null;
    sha256: string | null;
    dhash: string | null;
    format: string;
    resolution: string | null;
    uploadedAt: Date;
  } | null;
  ai: {
    model: string;
    analysedAt: Date;
    faceDetected: boolean | null;
    branches: { label: string; score: number | null }[];
    warnings: string[];
  } | null;
  decision: {
    reasons: string[];
    factors: { label: string; value: number; weight: number | null }[];
    weightedScore: number | null;
  } | null;
  source: { device: string; finding: string; score: number | null; fields: [string, string][] } | null;
  images: ReportImage[];
  reviews: { decision: string; by: string; at: Date; comment: string | null }[];
  audit: { at: Date; actor: string; action: string; detail: string; hash: string | null; hashOk: boolean }[];
  live: {
    startedAt: Date;
    endedAt: Date | null;
    status: string;
    samples: number;
    averageQuality: number | null;
    poorSamples: number;
    rollingScores: number;
    flaggedWindows: number;
    frames: number;
    averageFake: number | null;
    rollingAuthenticity: number | null;
  }[];
}

type Json = Record<string, unknown>;

function record(value: unknown): Json {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** GPS is left out on purpose: a report may be passed on, a location shouldn't be. */
const EXIF_FIELDS = ["Make", "Model", "Software", "DateTimeOriginal", "CreateDate", "ModifyDate"];

const ACTION_TEXT: Record<string, string> = {
  CREATE_CASE: "Case created",
  UPDATE_STATUS: "Status changed",
  ASSIGN_REVIEWER: "Reviewer assigned",
  AUTO_ASSIGN_REVIEWER: "Reviewer assigned automatically",
  PIPELINE_FAILED: "Analysis failed",
  RERUN_ANALYSIS: "Analysis requested again",
  GENERATE_REPORT: "Report generated",
  DOWNLOAD_REPORT: "Report downloaded",
};

async function loadImage(title: string, note: string, url: string | null): Promise<ReportImage | null> {
  if (!url) return null;
  const file = mediaFile(url);
  try {
    if (!file) throw new Error("outside the media folders");
    const bytes = fs.readFileSync(file);
    const { data, info } = await sharp(bytes)
      .resize({ width: 1000, height: 1000, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
    return {
      title,
      note,
      image: { jpeg: data, width: info.width, height: info.height },
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    };
  } catch (err) {
    console.warn(`[6.10] Evidence image unavailable (${title}):`, err instanceof Error ? err.message : err);
    return { title, note, image: null, sha256: null };
  }
}

export async function collectReportData(caseId: string): Promise<ReportData | null> {
  const c = await prisma.case.findUnique({
    where: { id: caseId },
    include: {
      author: { select: { name: true, role: { select: { name: true } } } },
      verdicts: { orderBy: { decidedAt: "desc" } },
      auditLogs: {
        orderBy: { timestamp: "asc" },
        include: { userRef: { select: { name: true, role: { select: { name: true } } } } },
      },
      mediaAssets: {
        orderBy: { createdAt: "asc" },
        include: {
          fingerprints: true,
          sourceMetadata: true,
          forgeryResults: { orderBy: { createdAt: "desc" }, take: 1, include: { evidenceVisuals: true } },
        },
      },
      streamSessions: {
        orderBy: { startedAt: "asc" },
        include: {
          qualityLogs: { select: { score: true, level: true } },
          rollingScores: { select: { flagged: true, avgScore: true } },
        },
      },
    },
  });
  if (!c) return null;

  const users = new Map(
    (await prisma.user.findMany({ select: { id: true, name: true } })).map((u) => [u.id, u.name])
  );
  const nameOf = (id: unknown) => (typeof id === "string" ? (users.get(id) ?? "a deleted account") : null);

  const isReview = (trace: unknown) => record(trace).source === "human_review";
  const latest = c.verdicts[0] ?? null;
  const engine = c.verdicts.find((v) => !isReview(v.ruleTraceJson)) ?? null;
  const engineTrace = record(engine?.ruleTraceJson);
  const breakdown = record(engineTrace.breakdown);
  const weights = record(breakdown.weights);

  const asset = c.mediaAssets[0] ?? null;
  const result = asset?.forgeryResults[0] ?? null;
  const raw = record(result?.rawOutputJson);
  const visual = result?.evidenceVisuals[0] ?? null;
  const meta = parseExplanationMeta(visual?.explanationText);
  const fingerprint = asset?.fingerprints[0] ?? null;
  const exif = record(asset?.sourceMetadata?.exifJson);
  const integrity = asset ? analyzeSourceIntegrity(exif) : null;
  const created = c.auditLogs.find((l) => l.action === "CREATE_CASE");

  const sessionIds = c.streamSessions.map((s) => s.id);
  const frameStats = sessionIds.length
    ? await prisma.streamFrame.groupBy({
        by: ["sessionId"],
        where: { sessionId: { in: sessionIds } },
        _avg: { forgeryScore: true },
        _count: { _all: true },
      })
    : [];
  const framesBySession = new Map(frameStats.map((row) => [row.sessionId, row]));

  const images = await Promise.all([
    loadImage(
      "Analysed image",
      "Working copy: rotated upright and re-encoded for analysis. The original's SHA-256 is in section 2.",
      asset?.storageUrl ?? null
    ),
    loadImage(
      "Grad-CAM overlay",
      meta?.summary ?? "Areas that most influenced the deepfake score.",
      meta?.overlayUrl ?? visual?.heatmapUrl ?? null
    ),
    loadImage("Grad-CAM heatmap", "The same areas without the photo.", meta?.heatmapUrl ?? null),
    loadImage(
      "Error Level Analysis (ELA)",
      "Bright areas compress differently from the rest and may have been edited.",
      text(raw.ela_url)
    ),
  ]);

  const factor = (label: string, key: string, weight: string) => {
    const value = numberOrNull(breakdown[key]);
    return value === null ? [] : [{ label, value, weight: numberOrNull(weights[weight]) }];
  };

  return {
    caseId: c.id,
    title: c.title,
    status: c.status,
    accessMode: accessModeForAuthorRole(c.author?.role?.name),
    createdAt: c.createdAt,
    submittedBy: c.author?.name ?? nameOf(c.reporterId),
    verdict: latest?.finalVerdict ?? null,
    verdictConfidence: latest && !isReview(latest.ruleTraceJson) ? latest.confidence : null,
    reviewed: !!latest && isReview(latest.ruleTraceJson),
    trustScore: c.trustScore,
    riskLevel: c.riskLevel,
    evidence: asset && {
      fileName: text(record(created?.metadataJson).fileName),
      sha256: fingerprint?.sha256 ?? null,
      dhash: fingerprint?.dhash ?? null,
      format: asset.fileType,
      resolution: asset.resolution,
      uploadedAt: asset.createdAt,
    },
    ai: result && {
      model: result.modelName,
      analysedAt: result.createdAt,
      faceDetected: typeof raw.face_detected === "boolean" ? raw.face_detected : null,
      branches: [
        { label: "Deepfake face swap", score: numberOrNull(record(raw.deepfake).probability_fake) },
        { label: "Tampering / splicing", score: numberOrNull(record(raw.tampering).probability_tampered) },
        { label: "Fully AI-generated face", score: numberOrNull(record(raw.synthetic).probability_synthetic) },
      ],
      warnings: Array.isArray(raw.warnings)
        ? raw.warnings.filter((w): w is string => typeof w === "string")
        : [],
    },
    decision: engine && {
      reasons: decisionReasons(engineTrace),
      factors: [
        ...factor("AI evidence", "forgery_factor", "forgery"),
        ...factor("Source metadata", "exif_factor", "exif"),
        ...factor("Earlier evidence", "fingerprint_factor", "fingerprint"),
      ],
      weightedScore: numberOrNull(engineTrace.weighted_score),
    },
    source: integrity && {
      device: asset?.sourceMetadata?.deviceFingerprint ?? integrity.deviceFingerprint,
      finding: integrity.softwareFlag,
      score: asset?.sourceMetadata?.integrityScore ?? null,
      fields: EXIF_FIELDS.flatMap((key): [string, string][] => {
        const value = text(exif[key]);
        return value ? [[key, value.slice(0, 120)]] : [];
      }),
    },
    images: images.filter((i): i is ReportImage => i !== null),
    reviews: c.verdicts
      .filter((v) => isReview(v.ruleTraceJson))
      .reverse()
      .map((v) => {
        const t = record(v.ruleTraceJson);
        return {
          // Restoring from the archive is recorded like a review but isn't one
          decision:
            t.fromStatus === "Archived"
              ? `Restored from archive as ${t.toStatus}`
              : t.toStatus === "Verified"
                ? "Approved as genuine"
                : "Confirmed as flagged",
          by: `${nameOf(t.actor) ?? "Unknown"}${text(t.role) ? ` (${t.role})` : ""}`,
          at: v.decidedAt,
          comment: text(t.comment),
        };
      }),
    audit: c.auditLogs.map((l) => {
      const m = record(l.metadataJson);
      const details = [
        text(m.newStatus) && `to ${m.newStatus}`,
        text(m.reason),
        (text(m.reviewerId) || text(m.assignedTo)) &&
          `reviewer: ${nameOf(m.reviewerId ?? m.assignedTo)}`,
        text(m.reportNumber),
        text(m.comment) && `comment: ${m.comment}`,
        text(m.error),
      ];
      return {
        at: l.timestamp,
        actor: `${l.userRef.name}${l.userRef.role ? ` (${l.userRef.role.name})` : ""}`,
        action: ACTION_TEXT[l.action] ?? l.action,
        detail: details.filter(Boolean).join("; "),
        hash: l.hash,
        hashOk: l.hash !== null && l.hash === computeAuditHash(l),
      };
    }),
    live: c.streamSessions.map((s) => {
      const frameRow = framesBySession.get(s.id);
      const rolls = s.rollingScores;
      return {
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        status: s.status,
        samples: s.qualityLogs.length,
        averageQuality: s.qualityLogs.length
          ? s.qualityLogs.reduce((sum, q) => sum + q.score, 0) / s.qualityLogs.length
          : null,
        poorSamples: s.qualityLogs.filter((q) => q.level === "POOR").length,
        rollingScores: rolls.length,
        flaggedWindows: rolls.filter((r) => r.flagged).length,
        frames: frameRow?._count._all ?? 0,
        averageFake: frameRow?._avg.forgeryScore ?? null,
        rollingAuthenticity: rolls.length
          ? rolls.reduce((sum, r) => sum + r.avgScore, 0) / rolls.length
          : null,
      };
    }),
  };
}
