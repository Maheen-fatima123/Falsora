/// <reference types="bun-types" />
import { describe, expect, test } from "bun:test";
import { addDays, casesToCsv, computeAnalytics, csvCell, dayIn, daysBetween, riskBand, type CaseRow } from "./analytics";
import { periodStart } from "./analyticsSnapshots";

const at = (iso: string) => new Date(iso);
const base: CaseRow = {
  id: "c", title: "T", status: "Analyzing", riskLevel: null, trustScore: null,
  createdAt: at("2026-11-10T10:00:00Z"), assignedTo: null,
  verdicts: [], jobs: [], forgery: [], auditLogs: [], reportCount: 0,
};
const make = (over: Partial<CaseRow>): CaseRow => ({ ...base, ...over });
const range = { from: "2026-11-09", to: "2026-11-11", timeZone: "UTC" };
const ai = (finalVerdict: string) => ({
  finalVerdict, decidedAt: at("2026-11-10T10:01:00Z"),
  ruleTraceJson: { source: "verification_orchestration_6_9" },
});
const human = (toStatus: string, fromStatus = "Flagged", actor = "r1", time = "2026-11-10T14:00:00Z") => ({
  finalVerdict: "X", decidedAt: at(time),
  ruleTraceJson: { source: "human_review", actor, fromStatus, toStatus },
});
const forged = (type: string, score: number, latency_ms?: number) => ({
  manipulationType: type, confidenceScore: score, createdAt: at("2026-11-10T10:00:30Z"), rawOutputJson: { latency_ms },
});
const run = (cases: CaseRow[]) => computeAnalytics(cases, [{ id: "r1", name: "Rev" }], range);

describe("counts", () => {
  test("old and new risk names merge, and missing risk is Pending", () => {
    expect(["Low", "Authentic", "Medium", "Uncertain", "High", "High-Risk", null, "Pending"].map(riskBand))
      .toEqual(["Low", "Low", "Medium", "Medium", "High", "High", "Pending", "Pending"]);
    expect(run([make({}), make({ riskLevel: "High-Risk" }), make({ riskLevel: "High" })]).byRisk)
      .toEqual({ Low: 0, Medium: 0, High: 2, Pending: 1 });
  });
  test("days without cases are zero, not missing", () => {
    const { trend } = run([make({ riskLevel: "Low" })]);
    expect(trend.map((t) => [t.date, t.Low])).toEqual([["2026-11-09", 0], ["2026-11-10", 1], ["2026-11-11", 0]]);
  });
  test("no data gives nulls, not zeros or NaN", () => {
    const r = run([]);
    expect([r.totals.averageTrust, r.pipeline.successRate, r.agreement.agreementRate, r.agreement.overturnRate]).toEqual([null, null, null, null]);
  });
  test("average trust ignores unscored cases", () => {
    expect(run([make({ trustScore: 0.4 }), make({ trustScore: 0.8 }), make({})]).totals.averageTrust).toBeCloseTo(0.6);
  });
});

describe("forgery and pipeline", () => {
  test("low scores are not detections", () => {
    const r = run([make({ forgery: [forged("DEEPFAKE", 0.9, 100)] }), make({ forgery: [forged("DEEPFAKE", 0.2, 300)] })]);
    expect(r.forgeryTypes.find((f) => f.type === "DEEPFAKE")!.count).toBe(1);
    expect(r.totals.averageAnalysisMs).toBe(200);
  });
  test("only the latest job counts", () => {
    const r = run([make({ jobs: [{ status: "FAILED", updatedAt: at("2026-11-10T10:00:00Z") }, { status: "COMPLETED", updatedAt: at("2026-11-10T11:00:00Z") }] })]);
    expect(r.pipeline).toEqual({ completed: 1, failed: 0, processing: 0, successRate: 1 });
  });
});

describe("reviews", () => {
  test("agreement and overturned flags", () => {
    const r = run([
      make({ verdicts: [ai("MANIPULATED"), human("Flagged")] }),
      make({ verdicts: [ai("INCONCLUSIVE"), human("Verified")] }),
      make({ verdicts: [human("Verified")] }),
    ]);
    expect(r.agreement).toEqual({ compared: 2, agreed: 1, aiFlagged: 2, aiFlagsOverturned: 1, agreementRate: 0.5, overturnRate: 0.5 });
    expect(r.totals.reviewed).toBe(3);
    expect(r.reviewers[0]).toMatchObject({ decided: 3, verified: 2, flagged: 1, overturned: 1 });
  });
  test("restoring an archived case is not a review", () => {
    expect(run([make({ verdicts: [ai("MANIPULATED"), human("Verified", "Archived")] })]).totals.reviewed).toBe(0);
  });
  test("a changed decision counts once, as the latest one", () => {
    const r = run([make({ verdicts: [human("Flagged"), human("Verified", "Flagged", "r1", "2026-11-10T16:00:00Z")] })]);
    expect(r.reviewers[0]).toMatchObject({ decided: 1, verified: 1, flagged: 0 });
  });
  test("review time runs from this reviewer's assignment", () => {
    const r = run([make({
      verdicts: [human("Verified")],
      auditLogs: [
        { action: "AUTO_ASSIGN_REVIEWER", timestamp: at("2026-11-10T08:00:00Z"), metadataJson: { reviewerId: "other" } },
        { action: "ASSIGN_REVIEWER", timestamp: at("2026-11-10T12:00:00Z"), metadataJson: { reviewerId: "r1" } },
        { action: "ASSIGN_REVIEWER", timestamp: at("2026-11-10T20:00:00Z"), metadataJson: { reviewerId: "r1" } },
      ],
    })]);
    expect(r.reviewers[0]!.averageHours).toBe(2);
  });
  test("open means flagged and not yet decided by the assignee", () => {
    const mine = { assignedTo: "r1", status: "Flagged" };
    expect(run([make(mine), make({ ...mine, verdicts: [human("Flagged")] }), make({ ...mine, status: "Verified" })]).reviewers[0]!.open).toBe(1);
  });
});

describe("dates", () => {
  test("the day follows the viewer's time zone", () => {
    expect(dayIn("UTC")(at("2026-11-10T20:30:00Z"))).toBe("2026-11-10");
    expect(dayIn("Asia/Karachi")(at("2026-11-10T20:30:00Z"))).toBe("2026-11-11");
  });
  test("ranges cross months and leap days", () => {
    expect(daysBetween("2028-02-28", "2028-03-01")).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
  });
  test("snapshot periods", () => {
    const sunday = at("2026-11-29T23:00:00Z");
    expect([periodStart("DAILY", sunday), periodStart("WEEKLY", sunday), periodStart("MONTHLY", sunday)]).toEqual(["2026-11-29", "2026-11-23", "2026-11-01"]);
  });
});

describe("csv", () => {
  test("quotes, commas and formulas are safe", () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("@x")).toBe("'@x");
    expect([csvCell(null), csvCell(-0.5)]).toEqual(["", "-0.5"]);
  });
  test("one row per case after the header", () => {
    const csv = casesToCsv([make({ title: "اردو", riskLevel: "Authentic", assignedTo: "r1" })], new Map([["r1", "Rev"]]), "UTC");
    const lines = csv.trimEnd().split("\r\n");
    expect(csv.startsWith("﻿Case ID")).toBe(true);
    expect(lines[1]).toBe("c,اردو,2026-11-10,Analyzing,Low,,,Rev,,,0");
  });
});
