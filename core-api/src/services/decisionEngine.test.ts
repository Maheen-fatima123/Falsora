/// <reference types="bun-types" />
import { describe, expect, test } from "bun:test";
import vectors from "../../../decision-engine/tests/trust_vectors.json" with { type: "json" };
import {
  calculateRollingTrustLocal,
  calculateTrustScoreLocal,
  decideCase,
  type TrustScoreInput,
} from "./decisionEngine";
import { verdictConfidence, verdictFromReview, verdictFromRisk } from "../utils/verdicts";

const rules = (trace: Record<string, unknown> | undefined) => trace?.rules_fired as string[];

describe("offline copy matches the decision engine", () => {
  for (const v of vectors.trust) {
    test(v.name, () => {
      const r = calculateTrustScoreLocal(v.input as TrustScoreInput);
      expect([r.trust_score, r.risk_level]).toEqual([v.trust_score, v.risk_level]);
      expect(rules(r.rule_trace)).toContain(v.rule);
    });
  }
  for (const v of vectors.rolling) {
    test(`rolling: ${v.name}`, () => {
      const f = v.frames;
      const frames = Array.isArray(f) ? f : Array<number>(f.times).fill(f.repeat);
      const r = calculateRollingTrustLocal(frames as number[]);
      expect([r.trust_score, r.risk_level, r.frames_used]).toEqual([v.trust_score, v.risk_level, v.frames_used]);
    });
  }
});

describe("decideCase", () => {
  const score = (forgery_score: number) =>
    calculateTrustScoreLocal({ forgery_score, exif_flags: [], fingerprint_match: false, integrity_score: 0.95 });
  const normal = { priorEvidence: false, aiAvailable: true };

  test("Low is verified; Medium and High are flagged", () => {
    expect([0.1, 0.5, 0.9].map((f) => decideCase(score(f), normal).status)).toEqual(["Verified", "Flagged", "Flagged"]);
  });
  test("prior evidence sends a Low case to review and says why", () => {
    const d = decideCase(score(0.1), { ...normal, priorEvidence: true });
    expect([d.status, d.riskLevel]).toEqual(["Flagged", "Medium"]);
    expect(rules(d.ruleTrace)).toContain("override_prior_evidence_review");
    expect((d.ruleTrace.decision as any).recommended_case_status).toBe("Flagged");
  });
  test("prior evidence never lowers a High case", () => {
    expect(decideCase(score(0.9), { ...normal, priorEvidence: true }).riskLevel).toBe("High");
  });
  test("without AI evidence a case is neither cleared nor called manipulated", () => {
    const d = decideCase(score(0.5), { ...normal, aiAvailable: false });
    expect([d.status, d.riskLevel]).toEqual(["Flagged", "Medium"]);
    expect(rules(d.ruleTrace)).toContain("override_ai_unavailable");
  });
  test("the original result is not modified", () => {
    const r = score(0.1);
    decideCase(r, { priorEvidence: true, aiAvailable: false });
    expect(rules(r.rule_trace)).not.toContain("override_ai_unavailable");
  });
});

describe("verdicts", () => {
  test("from risk", () => {
    expect(verdictFromRisk("Low", "Verified")).toBe("GENUINE");
    expect(verdictFromRisk("Medium", "Flagged")).toBe("INCONCLUSIVE");
    expect(verdictFromRisk("High", "Flagged")).toBe("MANIPULATED");
    expect(verdictFromRisk("High-Risk", "Flagged")).toBe("MANIPULATED");
    expect(verdictFromRisk("Low", "Flagged")).not.toBe("GENUINE");
  });
  test("a reviewer's decision decides the verdict", () => {
    expect([verdictFromReview("Verified"), verdictFromReview("Flagged")]).toEqual(["GENUINE", "MANIPULATED"]);
  });
  test("low trust is high confidence in MANIPULATED", () => {
    expect(verdictConfidence("MANIPULATED", 0.1)).toBeCloseTo(0.9);
    expect(verdictConfidence("GENUINE", 0.9)).toBe(0.9);
  });
});
