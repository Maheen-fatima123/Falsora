/**
 * Module 6.9 — Verification Orchestration
 *
 * Sequences: upload → fingerprint → integrity → forgery AI → trust decision
 * → case status / verdict → optional reviewer assign.
 *
 * The VerificationJob table is the queue, so work survives a restart:
 *  - A worker claims a job by writing its own runToken. Every later write checks
 *    that token, so a run that timed out or was replaced can't change anything.
 *  - Temporary failures go back to PENDING and are tried again.
 *  - A sweep picks up jobs whose worker stopped sending heartbeats.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { prisma } from "../db";
import { appendAuditLog } from "../utils/audit";
import { autoAssignReviewer } from "../utils/autoAssign";
import { accessModeForAuthorRole } from "../utils/caseAccess";
import {
  mediaFile,
  originalMediaFile,
  publishEvidenceFile,
  publishExplanationArtifacts,
} from "../utils/evidenceAssets";
import { notifyAdmins, notifyCaseEvent } from "../utils/notify";
import { analyzeSourceIntegrity } from "../utils/sourceIntegrity";
import { verdictConfidence, verdictFromRisk } from "../utils/verdicts";
import { analyzeForgery, type ForgeryAnalysis } from "./aiEngine";
import { decideCase, getTrustScore, MIN_RELIABLE_DIMENSION } from "./decisionEngine";

export const PIPELINE_STAGES = [
  "UPLOAD",
  "FINGERPRINT",
  "INTEGRITY",
  "FORGERY",
  "DECISION",
] as const;

export type PipelineStage = (typeof PIPELINE_STAGES)[number];

const setting = (name: string, fallback: number) => Number(process.env[name]) || fallback;

export const MAX_ATTEMPTS = 3;
const ATTEMPT_TIMEOUT_MS = setting("VERIFICATION_TIMEOUT_MS", 90_000);
/** Waits 1x then 4x this long before the second and third attempt. */
const RETRY_BASE_MS = setting("VERIFICATION_RETRY_BASE_MS", 2_000);
const CONCURRENCY = setting("VERIFICATION_CONCURRENCY", 2);
/** A running job with no heartbeat for this long has lost its worker. */
const STALE_MS = setting("VERIFICATION_STALE_MS", 60_000);
const HEARTBEAT_MS = STALE_MS / 6;
const SWEEP_MS = setting("VERIFICATION_SWEEP_MS", 30_000);
/**
 * Servers may share a database but not a disk, so a job whose image isn't here
 * is left for the server that has it, and only given up on after this long.
 */
const MISSING_FILE_GRACE_MS = 60 * 60 * 1000;

export function stageProgress(stage: string | null | undefined, status?: string | null): number {
  if (status === "COMPLETED") return 100;
  if (status === "FAILED") return 100;
  const idx = PIPELINE_STAGES.indexOf(stage as PipelineStage);
  if (idx < 0) return 8;
  // Mid-stage estimate: UPLOAD=12 … DECISION=88
  return Math.min(92, Math.round(((idx + 1) / PIPELINE_STAGES.length) * 88));
}

/** Upload already did the first stages; the worker starts at the AI analysis. */
export async function createVerificationJob(caseId: string, mediaId: string) {
  return prisma.verificationJob.create({
    data: { caseId, mediaId, status: "PENDING", stage: "INTEGRITY" },
  });
}

/** Worth trying again: the same job may succeed later. */
class RetryableError extends Error {}
/** Another worker owns the job now, or it was deleted. Stop without a trace. */
class ClaimLostError extends Error {}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error || "Unknown error");
}

const JOB_INCLUDE = {
  caseRef: { include: { author: { select: { role: { select: { name: true } } } } } },
  mediaRef: { include: { fingerprints: true, sourceMetadata: true } },
} as const;

function loadJob(id: string) {
  return prisma.verificationJob.findUnique({ where: { id }, include: JOB_INCLUDE });
}

type Job = NonNullable<Awaited<ReturnType<typeof loadJob>>>;

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const waiting: string[] = [];
const running = new Set<string>();

/** Run a job as soon as a worker is free. Safe to call more than once. */
export function enqueueVerification(jobId: string): void {
  if (running.has(jobId) || waiting.includes(jobId)) return;
  waiting.push(jobId);
  pump();
}

function pump(): void {
  while (running.size < CONCURRENCY && waiting.length > 0) {
    const jobId = waiting.shift()!;
    running.add(jobId);
    void processJob(jobId)
      .catch((err) => console.error(`[6.9] Job ${jobId}:`, errorText(err)))
      .finally(() => {
        running.delete(jobId);
        pump();
      });
  }
}

/** Take ownership of a waiting or abandoned job. Null if someone else has it. */
async function claim(jobId: string): Promise<{ job: Job; token: string } | null> {
  const token = crypto.randomUUID();
  const { count } = await prisma.verificationJob.updateMany({
    where: {
      id: jobId,
      OR: [
        { status: "PENDING" },
        { status: "PROCESSING", updatedAt: { lt: new Date(Date.now() - STALE_MS) } },
      ],
    },
    data: {
      status: "PROCESSING",
      runToken: token,
      attempts: { increment: 1 },
      nextAttemptAt: null,
    },
  });
  if (count === 0) return null;
  const job = await loadJob(jobId);
  return job && { job, token };
}

/** Update the job only while this run still owns it. */
async function updateOwned(
  jobId: string,
  token: string,
  data: { stage?: PipelineStage; updatedAt?: Date }
): Promise<void> {
  const { count } = await prisma.verificationJob.updateMany({
    where: { id: jobId, runToken: token, status: "PROCESSING" },
    data,
  });
  if (count === 0) throw new ClaimLostError();
}

async function processJob(jobId: string): Promise<void> {
  const claimed = await claim(jobId);
  if (!claimed) return;
  const { job, token } = claimed;

  // Counts crashes as well as failures, so one bad image can't restart forever
  if (job.attempts > MAX_ATTEMPTS) {
    await failJob(job, token, job.errorLog || "The analysis stopped unexpectedly too many times.");
    return;
  }

  const abort = new AbortController();
  const heartbeat = setInterval(() => {
    updateOwned(jobId, token, { updatedAt: new Date() }).catch((err) => {
      if (err instanceof ClaimLostError) abort.abort(err);
    });
  }, HEARTBEAT_MS);

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new RetryableError(`Analysis timed out after ${ATTEMPT_TIMEOUT_MS} ms`);
        abort.abort(error);
        reject(error);
      }, ATTEMPT_TIMEOUT_MS);
    });
    await Promise.race([runAttempt(job, token, abort.signal), timeout]);
  } catch (error) {
    if (error instanceof ClaimLostError || abort.signal.reason instanceof ClaimLostError) return;
    // Either call rotates or clears the token, so this run can no longer write
    if (job.attempts < MAX_ATTEMPTS) await retryLater(job, token, errorText(error));
    else await failJob(job, token, errorText(error));
  } finally {
    clearTimeout(timer);
    clearInterval(heartbeat);
  }
}

async function retryLater(job: Job, token: string, reason: string): Promise<void> {
  const delay = RETRY_BASE_MS * 4 ** (job.attempts - 1);
  console.warn(`[6.9] ${job.caseId}: attempt ${job.attempts} failed, retrying in ${delay} ms: ${reason}`);
  const { count } = await prisma.verificationJob.updateMany({
    where: { id: job.id, runToken: token, status: "PROCESSING" },
    data: {
      status: "PENDING",
      runToken: null,
      nextAttemptAt: new Date(Date.now() + delay),
      errorLog: `Attempt ${job.attempts} of ${MAX_ATTEMPTS}: ${reason}`.slice(0, 2000),
    },
  });
  // If the server stops before this fires, the sweep finds the job instead
  if (count > 0) setTimeout(() => enqueueVerification(job.id), delay).unref();
}

/** Give up: send the case to a person. No AI evidence means Medium, never High. */
async function failJob(job: Job, token: string | null, reason: string): Promise<void> {
  console.error(`[6.9] Pipeline failed for ${job.caseId}: ${reason}`);
  const flagged = await prisma.$transaction(
    async (tx) => {
      const owned = await tx.verificationJob.updateMany({
        where: {
          id: job.id,
          status: { in: ["PENDING", "PROCESSING"] },
          ...(token ? { runToken: token } : {}),
        },
        data: { status: "FAILED", runToken: null, nextAttemptAt: null, errorLog: reason.slice(0, 2000) },
      });
      if (owned.count === 0) return null;
      const moved = await tx.case.updateMany({
        // A person may have decided meanwhile; their status stays
        where: { id: job.caseId, status: "Analyzing" },
        data: { status: "Flagged", riskLevel: "Medium" },
      });
      return moved.count > 0;
    },
    { timeout: 15_000 }
  );
  if (flagged === null) return;

  const { caseId, caseRef } = job;
  if (caseRef.createdBy) {
    await appendAuditLog({
      caseId,
      userId: caseRef.createdBy,
      action: "PIPELINE_FAILED",
      metadataJson: { error: reason.slice(0, 500), attempts: job.attempts, orchestrator: "6.9" },
    });
  }
  // Technical detail goes to administrators, not to the uploader.
  await notifyAdmins(
    { event: "PIPELINE_FAILED", caseId, caseTitle: caseRef.title, extra: reason.slice(0, 120) },
    caseRef.createdBy
  );
  if (!flagged) return;
  if (caseRef.createdBy) {
    await notifyCaseEvent({
      event: "ANALYSIS_FAILED",
      caseId,
      caseTitle: caseRef.title,
      targetUserId: caseRef.createdBy,
    });
  }
  await autoAssignReviewer({ caseId, triggeredByUserId: caseRef.createdBy });
}

// ---------------------------------------------------------------------------
// One attempt
// ---------------------------------------------------------------------------

/** Inputs are read from the database, so a resumed or repeated run is the same. */
async function loadInputs(job: Job) {
  const { mediaRef } = job;
  const file = mediaFile(mediaRef.storageUrl);
  if (!file || !fs.existsSync(file)) throw new Error("The evidence file is missing on this server.");

  // Real original bytes for ELA (see falsora_ai/engine_66/tampering/ela.py):
  // `file` above is core-api's own re-encoded JPEG, which already erased the
  // upload's real compression history. Missing on pre-fix assets — ELA then
  // falls back to the processed copy, same as before this fix.
  const originalFile = originalMediaFile(mediaRef.storageUrl);
  const originalBuffer =
    originalFile && fs.existsSync(originalFile) ? fs.readFileSync(originalFile) : null;

  const exif = mediaRef.sourceMetadata?.exifJson as Record<string, unknown> | null | undefined;
  const integrity = analyzeSourceIntegrity(exif ?? {});
  const exifFlags: string[] = [];
  if (integrity.isTampered) exifFlags.push("software_detected");
  if (!exif || Object.keys(exif).length === 0) exifFlags.push("missing_exif");

  const fp = mediaRef.fingerprints[0];
  const same = [
    ...(fp?.sha256 ? [{ sha256: fp.sha256 }] : []),
    ...(fp?.dhash ? [{ dhash: fp.dhash }] : []),
  ];
  const earlier = same.length
    ? await prisma.mediaFingerprint.findMany({
        where: {
          OR: same,
          mediaId: { not: mediaRef.id },
          mediaRef: { createdAt: { lt: mediaRef.createdAt } },
        },
        select: { sha256: true },
      })
    : [];
  const fingerprintKind: "exact" | "near" | null =
    earlier.length === 0 ? null : earlier.some((e) => e.sha256 === fp?.sha256) ? "exact" : "near";

  // "WxH" string set at upload time (6.2). Malformed/absent -> not flagged;
  // this is an informational caveat, not something to fail the job over.
  const dims = mediaRef.resolution?.match(/^(\d+)x(\d+)$/);
  const lowQuality = dims
    ? Math.min(Number(dims[1]), Number(dims[2])) < MIN_RELIABLE_DIMENSION
    : false;

  return {
    buffer: fs.readFileSync(file),
    originalBuffer,
    fileName: path.basename(file),
    exifFlags,
    integrityScore: mediaRef.sourceMetadata?.integrityScore ?? null,
    fingerprintKind,
    lowQuality,
    accessMode: accessModeForAuthorRole(job.caseRef.author?.role?.name),
  };
}

// Reliability weight per branch, taken from each model's own measured test
// metric in README_AI.md/MODEL_CARD.md (M3: deepfake test video_auc=0.987;
// M4: tampering test image_auc=0.878; AI_GENERATED uses a third-party
// pretrained checkpoint with no in-repo benchmark, so it is weighted like
// the other auxiliary branch rather than the primary one). A noisier branch
// can still push the score up or down, but it can no longer single-handedly
// override a confident, more reliable branch the way a raw max did.
const BRANCH_WEIGHT: Record<string, number> = {
  DEEPFAKE: 0.6,
  TAMPERING: 0.3,
  AI_GENERATED: 0.3,
};

// A branch scoring at/above this is a "loud alarm": strong, specific evidence
// of its own manipulation type (e.g. a fully AI-generated image has no face
// to swap and nothing spliced in, so DEEPFAKE/TAMPERING legitimately read
// near-zero — that's not corroborating "clean", it's just the wrong detector
// for this forgery type). Averaging such a case dilutes a correct, confident
// catch into a false "looks fine". Below this threshold a high-ish single
// branch is still treated as ordinary noise and left to the weighted average.
const ALARM_THRESHOLD = 0.7;

// Only branches with an in-repo measured benchmark (MODEL_CARD.md: deepfake
// video_auc=0.987, tampering image_auc=0.878) are allowed to trigger the
// loud-alarm floor above. AI_GENERATED uses a third-party checkpoint with no
// benchmark against this project's own data and a confirmed real-world
// false-positive (a genuine photo scored 99.2% "fully AI-generated" during
// manual testing, 2026-12-16) — letting it single-handedly force the whole
// case's score up would mean one unvalidated branch can override two
// validated branches that both correctly read low. It still feeds the
// weighted average below (BRANCH_WEIGHT), it just can't act as the floor.
const ALARM_ELIGIBLE_BRANCHES = new Set(["DEEPFAKE", "TAMPERING"]);

/**
 * Fuses whichever branches ran into one score, weighted by each branch's own
 * measured reliability (see BRANCH_WEIGHT) instead of blindly taking
 * whichever branch happened to score highest ("most suspicious wins",
 * issue #19) — that let a single weaker branch's false positive override a
 * stronger branch's correct, confident "clean" verdict. `manipulationType`
 * still reports the single most suspicious branch, for display/explanation
 * only; it no longer decides the score by itself.
 *
 * On top of the weighted average, a loud-alarm floor (see ALARM_THRESHOLD)
 * stops the opposite failure: different branches target different forgery
 * types, so two branches legitimately scoring low (wrong detector for this
 * case) must not be allowed to average away a third branch's strong,
 * specific catch. The floor only engages above ALARM_THRESHOLD, so it can't
 * reopen issue #19 — a merely elevated-but-not-confident single branch still
 * just feeds the weighted average like before. Only ALARM_ELIGIBLE_BRANCHES
 * can trigger the floor (see its comment) — AI_GENERATED can still win
 * `manipulationType` for display and still feeds the weighted average, but
 * cannot unilaterally force the fused score up on its own.
 */
function readScores(analysis: ForgeryAnalysis | null) {
  const fr = analysis?.forgery_result;
  const branches: [string, number | null][] = [
    ["DEEPFAKE", fr?.deepfake?.probability_fake ?? null],
    ["TAMPERING", fr?.tampering?.probability_tampered ?? null],
    ["AI_GENERATED", fr?.synthetic?.probability_synthetic ?? null],
  ];
  const present = branches.filter(
    (b): b is [string, number] => b[1] !== null
  );
  if (present.length === 0) {
    // No branch scored — same as having no AI evidence.
    return { score: 0.5, manipulationType: null, available: false };
  }

  const [firstLabel, firstValue] = present[0]!;
  let manipulationType = firstLabel;
  let maxValue = firstValue;
  let alarmMax = ALARM_ELIGIBLE_BRANCHES.has(firstLabel) ? firstValue : -Infinity;
  let weightedSum = 0;
  let weightTotal = 0;
  for (const [label, value] of present) {
    if (value > maxValue) {
      manipulationType = label;
      maxValue = value;
    }
    if (ALARM_ELIGIBLE_BRANCHES.has(label) && value > alarmMax) {
      alarmMax = value;
    }
    const weight = BRANCH_WEIGHT[label] ?? 0.3;
    weightedSum += value * weight;
    weightTotal += weight;
  }
  let score = weightedSum / weightTotal;

  // Loud-alarm floor: a confident single *validated* branch can raise the
  // fused score, never lower it — it only protects against dilution, it
  // never overrides a higher weighted score from multiple agreeing branches.
  if (alarmMax >= ALARM_THRESHOLD && score < alarmMax) {
    score = alarmMax;
  }

  return { score, manipulationType, available: true };
}

async function runAttempt(job: Job, token: string, signal: AbortSignal): Promise<void> {
  const { caseId, caseRef, mediaId } = job;
  const startStatus = caseRef.status;
  const startedAt = new Date();
  const input = await loadInputs(job);

  await updateOwned(job.id, token, { stage: "FORGERY" });
  const ai = await analyzeForgery(
    input.buffer,
    input.fileName,
    job.mediaRef.fileType,
    caseId,
    signal,
    input.originalBuffer
  );
  signal.throwIfAborted();
  if (!ai.ok && ai.retryable && job.attempts < MAX_ATTEMPTS) throw new RetryableError(ai.reason);
  const analysis = ai.ok ? ai.analysis : null;
  const scores = readScores(analysis);

  await updateOwned(job.id, token, { stage: "DECISION" });
  const trust = await getTrustScore({
    forgery_score: scores.score,
    exif_flags: input.exifFlags,
    fingerprint_match: input.fingerprintKind !== null,
    integrity_score: input.integrityScore,
    fingerprint_kind: input.fingerprintKind,
  });
  if (!trust) throw new RetryableError("Decision engine returned no trust score");
  const { status, riskLevel, ruleTrace } = decideCase(trust, {
    priorEvidence: input.fingerprintKind !== null,
    aiAvailable: scores.available,
    lowQuality: input.lowQuality,
  });
  const finalVerdict = verdictFromRisk(riskLevel, status, scores.score);

  const elaUrl = publishEvidenceFile(analysis?.ela_path, "ela", caseId);
  const published = publishExplanationArtifacts(analysis?.explanation ?? null, caseId);
  signal.throwIfAborted();

  // Everything the run produces is saved together, and only if it still owns the
  // job: a late finish after a timeout rolls back here.
  const applied = await prisma.$transaction(
    async (tx) => {
      const owned = await tx.verificationJob.updateMany({
        where: { id: job.id, runToken: token, status: "PROCESSING" },
        data: {
          status: "COMPLETED",
          runToken: null,
          errorLog: ai.ok ? null : `No AI result: ${ai.reason}`.slice(0, 2000),
        },
      });
      if (owned.count === 0) throw new ClaimLostError();

      if (analysis) {
        const fr = analysis.forgery_result;
        await tx.forgeryResult.create({
          data: {
            mediaId,
            modelName: fr.deepfake?.model_name || fr.tampering?.model_name || "falsora_ai",
            confidenceScore: scores.score,
            manipulationType: scores.manipulationType,
            rawOutputJson: (elaUrl ? { ...fr, ela_url: elaUrl } : fr) as object,
            ...(analysis.explanation
              ? {
                  evidenceVisuals: {
                    create: {
                      heatmapUrl: published?.overlayUrl || analysis.explanation.overlay_path || "",
                      explanationText: JSON.stringify({
                        method: published?.method || analysis.explanation.method,
                        targetLayer: published?.targetLayer || analysis.explanation.target_layer,
                        overlayUrl: published?.overlayUrl || null,
                        heatmapUrl: published?.heatmapUrl || null,
                        summary: published?.summary,
                        faceDetected: fr.face_detected,
                      }),
                    },
                  },
                }
              : {}),
          },
        });
      }

      // A person's decision made while the analysis ran is kept
      const reviews = await tx.verdict.findMany({
        where: { caseId, decidedAt: { gte: job.createdAt } },
        select: { ruleTraceJson: true },
      });
      const reviewed = reviews.some(
        (v) => (v.ruleTraceJson as { source?: string } | null)?.source === "human_review"
      );
      const moved =
        reviewed || (startStatus !== "Analyzing" && startStatus !== "Flagged")
          ? { count: 0 }
          : await tx.case.updateMany({
              where: { id: caseId, status: startStatus },
              data: { status },
            });
      const keptStatus = moved.count === 0;

      await tx.case.update({
        where: { id: caseId },
        data: { trustScore: trust.trust_score, riskLevel },
      });
      await tx.verdict.create({
        data: {
          caseId,
          mediaId,
          finalVerdict,
          confidence: Math.max(0, Math.min(1, verdictConfidence(finalVerdict, trust.trust_score))),
          // Dated before the person's decision, so that one stays the latest
          ...(keptStatus ? { decidedAt: startedAt } : {}),
          ruleTraceJson: {
            source: "verification_orchestration_6_9",
            ...ruleTrace,
            forgery_score: scores.score,
            accessMode: input.accessMode,
            breakdown: trust.breakdown,
            legacy_risk_level: trust.legacy_risk_level,
            ai_available: scores.available,
            attempts: job.attempts,
          } as object,
        },
      });
      return { keptStatus };
    },
    { timeout: 15_000 }
  );

  // The result is saved. Nothing below may send the job back for another try.
  await afterCompletion(job, applied.keptStatus, {
    status,
    riskLevel,
    trustScore: trust.trust_score,
    breakdown: trust.breakdown,
    aiAvailable: scores.available,
  }).catch((err) => console.error(`[6.9] Follow-up for ${caseId}:`, errorText(err)));
}

async function afterCompletion(
  job: Job,
  keptStatus: boolean,
  result: {
    status: string;
    riskLevel: string;
    trustScore: number;
    breakdown: unknown;
    aiAvailable: boolean;
  }
): Promise<void> {
  const { caseId, caseRef } = job;
  const userId = caseRef.createdBy;
  if (userId) {
    await appendAuditLog({
      caseId,
      userId,
      action: "UPDATE_STATUS",
      metadataJson: {
        ...(keptStatus ? {} : { newStatus: result.status }),
        reason: keptStatus
          ? "AI Analysis Complete; status kept because a person already decided"
          : "AI Analysis Complete",
        riskLevel: result.riskLevel,
        breakdown: result.breakdown as object,
        orchestrator: "6.9",
        attempts: job.attempts,
        aiAvailable: result.aiAvailable,
      },
    });
  }
  if (keptStatus) return;

  const base = { caseId, caseTitle: caseRef.title };
  const summary = `risk ${result.riskLevel}, trust ${Math.round(result.trustScore * 100)}%`;
  if (userId) {
    await notifyCaseEvent({
      ...base,
      event: result.status === "Flagged" ? "CASE_FLAGGED" : "ANALYSIS_COMPLETE",
      targetUserId: userId,
      extra: summary,
      ...(result.riskLevel === "High" ? { severity: "critical" as const } : {}),
    });
  }
  if (result.riskLevel === "High") {
    await notifyAdmins({ ...base, event: "HIGH_RISK_CASE", extra: summary }, userId);
  }
  if (result.status === "Flagged") {
    await autoAssignReviewer({ caseId, triggeredByUserId: userId });
  }
}

// ---------------------------------------------------------------------------
// Recovery
// ---------------------------------------------------------------------------

/** Find work that no worker is doing: due retries, dead workers, missing jobs. */
export async function sweepJobs(now = Date.now()): Promise<void> {
  // A case whose job was never created, because the server stopped in between
  const orphans = await prisma.case.findMany({
    where: {
      status: "Analyzing",
      jobs: { none: {} },
      mediaAssets: { some: {} },
      createdAt: { lt: new Date(now - 5 * 60_000) },
    },
    select: { id: true, mediaAssets: { select: { id: true, storageUrl: true }, take: 1 } },
    take: 50,
  });
  for (const c of orphans) {
    const asset = c.mediaAssets[0]!;
    const file = mediaFile(asset.storageUrl);
    if (file && fs.existsSync(file)) await createVerificationJob(c.id, asset.id);
  }

  const jobs = await prisma.verificationJob.findMany({
    where: {
      OR: [
        {
          status: "PENDING",
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date(now) } }],
        },
        { status: "PROCESSING", updatedAt: { lt: new Date(now - STALE_MS) } },
      ],
    },
    include: JOB_INCLUDE,
    take: 50,
  });
  for (const job of jobs) {
    if (running.has(job.id) || waiting.includes(job.id)) continue;
    const file = mediaFile(job.mediaRef.storageUrl);
    if (file && fs.existsSync(file)) {
      console.log(`[6.9] Resuming job ${job.id} for case ${job.caseId}`);
      enqueueVerification(job.id);
    } else if (job.createdAt.getTime() < now - MISSING_FILE_GRACE_MS) {
      await failJob(job, null, "The evidence file is missing, so the analysis can't run.");
    }
  }
}

/** Resume unfinished work now and keep checking while the server runs. */
export function startVerificationWorker(): void {
  const run = () =>
    sweepJobs().catch((err) => console.warn("[6.9] Sweep failed:", errorText(err)));
  void run();
  setInterval(run, SWEEP_MS).unref();
}

// ---------------------------------------------------------------------------
// Manual re-run
// ---------------------------------------------------------------------------

/** Analyse a flagged case again. Returns a reason when it can't be done. */
export async function rerunVerification(caseId: string): Promise<{ error?: string }> {
  const asset = await prisma.mediaAsset.findFirst({
    where: { caseId },
    orderBy: { createdAt: "asc" },
    select: { id: true, storageUrl: true },
  });
  const file = asset && mediaFile(asset.storageUrl);
  if (!asset || !file || !fs.existsSync(file)) {
    return { error: "The evidence file is not available on this server." };
  }
  const job = await prisma.$transaction(async (tx) => {
    const active = await tx.verificationJob.count({
      where: { caseId, status: { in: ["PENDING", "PROCESSING"] } },
    });
    if (active > 0) return null;
    // Only one of two simultaneous requests can change the status
    const moved = await tx.case.updateMany({
      where: { id: caseId, status: "Flagged" },
      data: { status: "Analyzing" },
    });
    if (moved.count === 0) return null;
    return tx.verificationJob.create({
      data: { caseId, mediaId: asset.id, status: "PENDING", stage: "INTEGRITY" },
    });
  });
  if (!job) return { error: "Only a flagged case that isn't being analysed can be run again." };
  enqueueVerification(job.id);
  return {};
}
