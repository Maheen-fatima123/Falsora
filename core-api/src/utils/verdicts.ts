import { prisma } from "../db";

export type FinalVerdict = "GENUINE" | "MANIPULATED" | "SUSPICIOUS" | "INCONCLUSIVE";

/** Same moderate-evidence cutoff decisionEngine.ts uses for "forgery_moderate_probability". */
const SUSPICIOUS_FORGERY_SCORE = 0.4;

/** Human-readable label for a raw FinalVerdict, for reports/UI. */
export const VERDICT_LABELS: Record<FinalVerdict, string> = {
  GENUINE: "Genuine",
  MANIPULATED: "Manipulated",
  SUSPICIOUS: "Suspicious — Review Recommended",
  INCONCLUSIVE: "Inconclusive",
};

/**
 * Persist a Verdict row for module 6.3 / 6.8 decision trail.
 * No-ops (logs) if the case has no media asset yet.
 */
export async function writeCaseVerdict(opts: {
  caseId: string;
  finalVerdict: FinalVerdict;
  confidence: number;
  ruleTrace?: Record<string, unknown>;
  mediaId?: string | null;
}): Promise<void> {
  try {
    let mediaId = opts.mediaId || null;
    if (!mediaId) {
      const asset = await prisma.mediaAsset.findFirst({
        where: { caseId: opts.caseId },
        select: { id: true },
        orderBy: { createdAt: "asc" },
      });
      mediaId = asset?.id || null;
    }
    if (!mediaId) {
      console.warn(`writeCaseVerdict: no media for case ${opts.caseId}`);
      return;
    }

    const confidence = Math.max(0, Math.min(1, opts.confidence));

    await prisma.verdict.create({
      data: {
        caseId: opts.caseId,
        mediaId,
        finalVerdict: opts.finalVerdict,
        confidence,
        ruleTraceJson: opts.ruleTrace ?? undefined,
      },
    });
  } catch (err) {
    console.warn("writeCaseVerdict failed:", err);
  }
}

/**
 * The decision engine's verdict (6.8). A flagged case is never GENUINE.
 *
 * `forgeryScore` (the fused AI score, 0-1) is optional context: a Medium-risk
 * case with real, moderate-or-higher AI evidence (>= SUSPICIOUS_FORGERY_SCORE)
 * is labelled SUSPICIOUS rather than lumped in with true toss-up cases
 * (missing AI evidence, conflicting signals near neutral) — those stay
 * INCONCLUSIVE. This only changes the label; the trust score, risk band, and
 * Flagged/Verified case status are unaffected.
 */
export function verdictFromRisk(
  riskLevel: string | null | undefined,
  status: string,
  forgeryScore?: number
): FinalVerdict {
  if (riskLevel === "High" || riskLevel === "High-Risk") return "MANIPULATED";
  if (status === "Verified" && (riskLevel === "Low" || riskLevel === "Authentic")) {
    return "GENUINE";
  }
  if (typeof forgeryScore === "number" && forgeryScore >= SUSPICIOUS_FORGERY_SCORE) {
    return "SUSPICIOUS";
  }
  return "INCONCLUSIVE";
}

/** Confidence in the verdict itself: low trust is high confidence in MANIPULATED. */
export function verdictConfidence(verdict: FinalVerdict, trustScore: number): number {
  if (verdict === "GENUINE") return trustScore;
  if (verdict === "MANIPULATED" || verdict === "SUSPICIOUS") return 1 - trustScore;
  return 0.5;
}

/** A reviewer's decision stands on its own, whatever the AI said. */
export function verdictFromReview(status: "Verified" | "Flagged"): FinalVerdict {
  return status === "Verified" ? "GENUINE" : "MANIPULATED";
}
