/**
 * Decision Engine Client — core-api → decision-engine (port 8001)
 *
 * Module 6.8: trust scoring with Low / Medium / High bands + rule_trace.
 * If the decision-engine is unreachable, a local fallback runs the same rules
 * so cases still get a persisted decision.
 */

const DECISION_ENGINE_URL =
  process.env.DECISION_ENGINE_URL || "http://localhost:8001";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TrustScoreInput {
  forgery_score: number;
  exif_flags: string[];
  fingerprint_match: boolean;
  integrity_score?: number | null;
  fingerprint_kind?: "exact" | "near" | null;
}

export type RiskBand = "Low" | "Medium" | "High";

export interface TrustScoreResult {
  trust_score: number;
  /** Scope §6.8 band: Low | Medium | High */
  risk_level: RiskBand | string;
  legacy_risk_level?: "Authentic" | "Uncertain" | "High-Risk" | string;
  breakdown: {
    forgery_factor: number;
    exif_factor: number;
    fingerprint_factor: number;
    weights?: { forgery: number; exif: number; fingerprint: number };
  };
  rule_trace?: Record<string, unknown>;
}

export interface RollingTrustResult {
  /** null until enough frames have arrived ("Insufficient"). */
  trust_score: number | null;
  risk_level: RiskBand | "Insufficient" | string;
  legacy_risk_level?: string | null;
  frames_used?: number;
}

export interface StatusValidateResult {
  valid: boolean;
  new_status?: string;
  error?: string;
}

const W_FORGERY = 0.6;
const W_EXIF = 0.25;
const W_FINGERPRINT = 0.15;
const THRESH_LOW = 0.7;
const THRESH_MEDIUM = 0.4;
const FORGERY_HIGH = 0.7;
const FORGERY_MODERATE = 0.4;
/** Shorter side, px. Below this, forgery-detection confidence is unreliable
 * (JPEG recompression/downscaling erases the pixel-level traces ELA and the
 * noise-residual branch look for) — purely informational, see decideCase(). */
export const MIN_RELIABLE_DIMENSION = 500;

/** [flag, factor, rule]. The worst one present decides. */
const EXIF_FLAGS: [string, number, string][] = [
  ["software_detected", 0.2, "exif_editing_software_detected"],
  ["timestamp_inconsistent", 0.45, "exif_timestamp_inconsistent"],
  ["missing_exif", 0.7, "exif_missing_inconclusive"],
];
const EXIF_UNKNOWN_FLAG_FACTOR = 0.8;

const ROLLING_WINDOW = 5;
const ROLLING_MIN_FRAMES = 3;

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const round4 = (v: number) => Number(v.toFixed(4));

const LEGACY: Record<RiskBand, string> = {
  Low: "Authentic",
  Medium: "Uncertain",
  High: "High-Risk",
};

function bandFromTrust(trust: number): RiskBand {
  return trust >= THRESH_LOW ? "Low" : trust >= THRESH_MEDIUM ? "Medium" : "High";
}

/** Named flags are specific findings, so they outrank the generic score. */
function exifFactorOf(input: TrustScoreInput): [number, string] {
  const flags = input.exif_flags || [];
  for (const [flag, factor, rule] of EXIF_FLAGS) {
    if (flags.includes(flag)) return [factor, rule];
  }
  if (typeof input.integrity_score === "number" && !Number.isNaN(input.integrity_score)) {
    return [clamp(input.integrity_score), "exif_integrity_score_used"];
  }
  if (flags.length) return [EXIF_UNKNOWN_FLAG_FACTOR, "exif_minor_unknown_flags"];
  return [1, "exif_clean_no_flags"];
}

/**
 * Same rules as decision-engine/modules/trust_engine.py (offline fallback).
 * Both are tested against decision-engine/tests/trust_vectors.json.
 */
export function calculateTrustScoreLocal(input: TrustScoreInput): TrustScoreResult {
  const rulesFired: string[] = [];

  const forgery = clamp(input.forgery_score);
  const forgeryFactor = 1 - forgery;
  if (forgery >= FORGERY_HIGH) rulesFired.push("forgery_high_probability");
  else if (forgery >= FORGERY_MODERATE) rulesFired.push("forgery_moderate_probability");
  else rulesFired.push("forgery_low_probability");

  const [exifFactor, exifRule] = exifFactorOf(input);
  rulesFired.push(exifRule);

  let fingerprintFactor = 1;
  if (!input.fingerprint_match) {
    rulesFired.push("fingerprint_no_prior_match");
  } else if (input.fingerprint_kind === "exact") {
    fingerprintFactor = 0.45;
    rulesFired.push("fingerprint_exact_duplicate");
  } else if (input.fingerprint_kind === "near") {
    fingerprintFactor = 0.6;
    rulesFired.push("fingerprint_near_duplicate");
  } else {
    fingerprintFactor = 0.5;
    rulesFired.push("fingerprint_duplicate_unspecified");
  }

  const weighted =
    forgeryFactor * W_FORGERY + exifFactor * W_EXIF + fingerprintFactor * W_FINGERPRINT;

  // Evidence cap: clean metadata is easy to fake, so it must not cancel out AI
  // evidence of manipulation. Strong evidence always means High risk; moderate
  // evidence never means Low risk.
  let trust = weighted;
  if (forgery >= FORGERY_HIGH) trust = Math.min(weighted, 1 - forgery);
  else if (forgery >= FORGERY_MODERATE) {
    trust = Math.min(weighted, Math.max(THRESH_MEDIUM, 1 - forgery));
  }
  if (trust < weighted) {
    rulesFired.push(
      forgery >= FORGERY_HIGH ? "cap_strong_forgery_evidence" : "cap_moderate_forgery_evidence"
    );
  }
  trust = round4(clamp(trust));

  const risk_level = bandFromTrust(trust);
  const legacy = LEGACY[risk_level];
  rulesFired.push(`classify_${risk_level.toLowerCase()}_risk_band`);

  const weights = { forgery: W_FORGERY, exif: W_EXIF, fingerprint: W_FINGERPRINT };
  return {
    trust_score: trust,
    risk_level,
    legacy_risk_level: legacy,
    breakdown: {
      forgery_factor: round4(forgeryFactor),
      exif_factor: round4(exifFactor),
      fingerprint_factor: round4(fingerprintFactor),
      weights,
    },
    rule_trace: {
      module: "6.8 Decision Intelligence Engine (local fallback)",
      weights,
      thresholds: {
        low_min_trust: THRESH_LOW,
        medium_min_trust: THRESH_MEDIUM,
        forgery_high: FORGERY_HIGH,
        forgery_moderate: FORGERY_MODERATE,
      },
      inputs: {
        forgery_score: round4(forgery),
        exif_flags: input.exif_flags || [],
        integrity_score: input.integrity_score ?? null,
        fingerprint_match: input.fingerprint_match,
        fingerprint_kind: input.fingerprint_kind ?? null,
      },
      weighted_score: round4(clamp(weighted)),
      rules_fired: rulesFired,
      decision: {
        trust_score: trust,
        risk_level,
        legacy_risk_level: legacy,
        recommended_case_status: risk_level === "Low" ? "Verified" : "Flagged",
      },
    },
  };
}

/** Same rules as calculate_rolling_trust() in trust_engine.py. */
export function calculateRollingTrustLocal(frameScores: number[]): RollingTrustResult {
  const recent = frameScores.slice(-ROLLING_WINDOW).map(clamp);
  if (recent.length < ROLLING_MIN_FRAMES) {
    return {
      trust_score: null,
      risk_level: "Insufficient",
      legacy_risk_level: null,
      frames_used: recent.length,
    };
  }
  let sum = 0;
  let total = 0;
  recent.forEach((score, i) => {
    sum += score * 2 ** i;
    total += 2 ** i;
  });
  const trust = round4(1 - sum / total);
  const risk_level = bandFromTrust(trust);
  return {
    trust_score: trust,
    risk_level,
    legacy_risk_level: LEGACY[risk_level],
    frames_used: recent.length,
  };
}

/**
 * Final decision for a case: the trust score plus two safety rules that can only
 * send a case to review, never clear one. Any rule applied is added to the trace.
 */
export function decideCase(
  result: TrustScoreResult,
  context: { priorEvidence: boolean; aiAvailable: boolean; lowQuality?: boolean }
): { status: "Flagged" | "Verified"; riskLevel: string; ruleTrace: Record<string, unknown> } {
  const trace = result.rule_trace ?? {};
  const rules = Array.isArray(trace.rules_fired) ? [...(trace.rules_fired as string[])] : [];

  let riskLevel: string = result.risk_level;
  // Not `else if`: both reasons are worth recording
  if (context.priorEvidence && isLowRisk(result.risk_level)) {
    riskLevel = "Medium";
    rules.push("override_prior_evidence_review");
  }
  if (!context.aiAvailable) {
    // Without AI evidence the case can be neither cleared nor called manipulated
    riskLevel = "Medium";
    rules.push("override_ai_unavailable");
  }
  // Informational only — does not change riskLevel/trust/status. Low-resolution
  // or heavily recompressed images erase the pixel-level traces the tampering
  // and ELA signals rely on, so a confident "clean" result deserves a caveat
  // even though the score itself is unaffected.
  if (context.lowQuality) {
    rules.push("low_quality_image_caveat");
  }

  const status = isElevatedRisk(riskLevel) ? "Flagged" : "Verified";
  return {
    status,
    riskLevel,
    ruleTrace: {
      ...trace,
      rules_fired: rules,
      decision: {
        ...((trace.decision as Record<string, unknown> | undefined) ?? {}),
        trust_score: result.trust_score,
        risk_level: riskLevel,
        legacy_risk_level: LEGACY[riskLevel as RiskBand] ?? result.legacy_risk_level,
        recommended_case_status: status,
      },
    },
  };
}

/** True when case should enter Flagged / review queue. */
export function isElevatedRisk(risk: string | null | undefined): boolean {
  return (
    risk === "High" ||
    risk === "Medium" ||
    risk === "High-Risk" ||
    risk === "Uncertain"
  );
}

export function isLowRisk(risk: string | null | undefined): boolean {
  return risk === "Low" || risk === "Authentic";
}

/**
 * Get composite trust score for a static media upload.
 */
export async function getTrustScore(
  input: TrustScoreInput
): Promise<TrustScoreResult | null> {
  try {
    const res = await fetch(`${DECISION_ENGINE_URL}/trust-score`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        forgery_score: input.forgery_score,
        exif_flags: input.exif_flags,
        fingerprint_match: input.fingerprint_match,
        integrity_score: input.integrity_score ?? null,
        fingerprint_kind: input.fingerprint_kind ?? null,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      console.warn(`[decision-engine] /trust-score returned ${res.status} — using local fallback`);
      return calculateTrustScoreLocal(input);
    }
    const data = (await res.json()) as TrustScoreResult;
    // Normalize older engines that only returned Authentic/Uncertain/High-Risk
    if (data.risk_level === "Authentic") data.risk_level = "Low";
    if (data.risk_level === "Uncertain") data.risk_level = "Medium";
    if (data.risk_level === "High-Risk") data.risk_level = "High";
    return data;
  } catch (err) {
    console.warn("[decision-engine] unreachable — local 6.8 fallback:", err);
    return calculateTrustScoreLocal(input);
  }
}

/** Live-session trust (6.13 - 6.16): latest frame forgery scores, oldest first. */
export async function getRollingTrustScore(
  frameScores: number[]
): Promise<RollingTrustResult> {
  try {
    const res = await fetch(`${DECISION_ENGINE_URL}/trust-score/rolling`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ frame_scores: frameScores.slice(-ROLLING_WINDOW) }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      console.warn(`[decision-engine] /trust-score/rolling returned ${res.status} — using local fallback`);
      return calculateRollingTrustLocal(frameScores);
    }
    return (await res.json()) as RollingTrustResult;
  } catch (err) {
    console.warn("[decision-engine] /trust-score/rolling unreachable — local fallback:", err);
    return calculateRollingTrustLocal(frameScores);
  }
}

/** Mirror of decision-engine/modules/orchestration.py (6.9 fail-closed local). */
export const VALID_STATUS_TRANSITIONS: Record<string, string[]> = {
  Analyzing: ["Flagged", "Verified", "Archived"],
  Flagged: ["Verified", "Analyzing", "Archived"],
  Verified: ["Archived"],
  Archived: ["Flagged", "Verified"],
};

export function validateStatusTransitionLocal(
  currentStatus: string,
  newStatus: string
): StatusValidateResult {
  if (currentStatus === newStatus) {
    return { valid: true, new_status: newStatus };
  }
  const allowed = VALID_STATUS_TRANSITIONS[currentStatus];
  if (!allowed) {
    return {
      valid: false,
      error: `Unknown current status: '${currentStatus}'`,
    };
  }
  if (!allowed.includes(newStatus)) {
    return {
      valid: false,
      error: `Cannot transition from '${currentStatus}' to '${newStatus}'. Allowed: ${allowed.join(", ")}`,
    };
  }
  return { valid: true, new_status: newStatus };
}

export async function validateStatusTransition(
  currentStatus: string,
  newStatus: string
): Promise<StatusValidateResult> {
  try {
    const res = await fetch(`${DECISION_ENGINE_URL}/case-status/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        current_status: currentStatus,
        new_status: newStatus,
      }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      console.warn(
        `[decision-engine] /case-status/validate returned ${res.status} — local 6.9 rules`
      );
      return validateStatusTransitionLocal(currentStatus, newStatus);
    }
    return (await res.json()) as StatusValidateResult;
  } catch (err) {
    console.warn(
      "[decision-engine] /case-status/validate unreachable — local 6.9 rules:",
      err
    );
    return validateStatusTransitionLocal(currentStatus, newStatus);
  }
}

export async function formatNotification(payload: {
  event: string;
  case_id: string;
  case_title: string;
  actor?: string;
  extra?: string;
}): Promise<{ type: string; message: string } | null> {
  try {
    const res = await fetch(`${DECISION_ENGINE_URL}/notifications/format`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    return (await res.json()) as { type: string; message: string };
  } catch {
    return null;
  }
}
