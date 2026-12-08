import { prisma } from "../db";

export type FinalVerdict = "GENUINE" | "MANIPULATED" | "INCONCLUSIVE";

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

/** The decision engine's verdict (6.8). A flagged case is never GENUINE. */
export function verdictFromRisk(
  riskLevel: string | null | undefined,
  status: string
): FinalVerdict {
  if (riskLevel === "High" || riskLevel === "High-Risk") return "MANIPULATED";
  if (status === "Verified" && (riskLevel === "Low" || riskLevel === "Authentic")) {
    return "GENUINE";
  }
  return "INCONCLUSIVE";
}

/** Confidence in the verdict itself: low trust is high confidence in MANIPULATED. */
export function verdictConfidence(verdict: FinalVerdict, trustScore: number): number {
  if (verdict === "GENUINE") return trustScore;
  if (verdict === "MANIPULATED") return 1 - trustScore;
  return 0.5;
}

/** A reviewer's decision stands on its own, whatever the AI said. */
export function verdictFromReview(status: "Verified" | "Flagged"): FinalVerdict {
  return status === "Verified" ? "GENUINE" : "MANIPULATED";
}
