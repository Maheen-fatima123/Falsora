/**
 * Module 6.11 — analytics calculations. Pure: rows in, statistics out, so every
 * rule here can be tested without a database.
 */

export const RISK_BANDS = ["Low", "Medium", "High", "Pending"] as const;
export type RiskBand = (typeof RISK_BANDS)[number];

export const CASE_STATUSES = ["Analyzing", "Flagged", "Verified", "Archived"] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

/** Older cases were saved as Authentic / Uncertain / High-Risk. */
export function riskBand(stored: string | null): RiskBand {
  switch (stored) {
    case "Low":
    case "Authentic":
      return "Low";
    case "Medium":
    case "Uncertain":
      return "Medium";
    case "High":
    case "High-Risk":
      return "High";
    default:
      return "Pending";
  }
}

/** A branch counts as a detection from this probability up. */
export const DETECTION_THRESHOLD = 0.5;

const FORGERY_LABELS: Record<string, string> = {
  DEEPFAKE: "Deepfake face swap",
  TAMPERING: "Tampering / splicing",
  AI_GENERATED: "AI-generated face",
};

export interface CaseRow {
  id: string;
  title: string;
  status: string;
  riskLevel: string | null;
  trustScore: number | null;
  createdAt: Date;
  assignedTo: string | null;
  verdicts: { finalVerdict: string; decidedAt: Date; ruleTraceJson: unknown }[];
  jobs: { status: string; updatedAt: Date }[];
  forgery: {
    manipulationType: string | null;
    confidenceScore: number;
    rawOutputJson: unknown;
    createdAt: Date;
  }[];
  auditLogs: { action: string; timestamp: Date; metadataJson: unknown }[];
  reportCount: number;
}

export interface Reviewer {
  id: string;
  name: string;
}

/** yyyy-mm-dd of an instant, in the given time zone. */
export function dayIn(timeZone: string): (date: Date) => string {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return (date) => format.format(date);
}

export function addDays(day: string, count: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + count);
  return d.toISOString().slice(0, 10);
}

/** Every day from first to last, inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  return days;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function latest<T>(rows: T[], time: (row: T) => Date): T | undefined {
  return rows.reduce<T | undefined>(
    (best, row) => (!best || time(row) > time(best) ? row : best),
    undefined
  );
}

function average(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

/** The AI pipeline's own verdict on the case, before any human review. */
function aiVerdict(c: CaseRow) {
  return latest(
    c.verdicts.filter(
      (v) => asRecord(v.ruleTraceJson).source === "verification_orchestration_6_9"
    ),
    (v) => v.decidedAt
  );
}

/** The latest reviewer decision. Restoring an archived case is not a review. */
export function humanReview(c: CaseRow) {
  const review = latest(
    c.verdicts.filter((v) => {
      const t = asRecord(v.ruleTraceJson);
      return (
        t.source === "human_review" &&
        t.fromStatus !== "Archived" &&
        (t.toStatus === "Verified" || t.toStatus === "Flagged")
      );
    }),
    (v) => v.decidedAt
  );
  if (!review) return null;
  const trace = asRecord(review.ruleTraceJson);
  const ai = aiVerdict(c);
  const decision = trace.toStatus as "Verified" | "Flagged";
  return {
    actor: typeof trace.actor === "string" ? trace.actor : null,
    decision,
    decidedAt: review.decidedAt,
    /** null when the AI gave no verdict to compare with. */
    agreesWithAi: ai ? (ai.finalVerdict !== "GENUINE") === (decision === "Flagged") : null,
  };
}

export function detection(c: CaseRow) {
  const f = latest(c.forgery, (r) => r.createdAt);
  if (!f || !f.manipulationType || f.confidenceScore < DETECTION_THRESHOLD) return null;
  return { type: f.manipulationType, label: FORGERY_LABELS[f.manipulationType] ?? f.manipulationType };
}

/** When the case was last given to this reviewer, before the given time. */
function assignedAt(c: CaseRow, reviewerId: string, before: Date): Date | null {
  const log = latest(
    c.auditLogs.filter((l) => {
      if (l.timestamp > before) return false;
      const meta = asRecord(l.metadataJson);
      return l.action === "UPDATE_STATUS"
        ? meta.assignedTo === reviewerId
        : meta.reviewerId === reviewerId;
    }),
    (l) => l.timestamp
  );
  return log?.timestamp ?? null;
}

export function computeAnalytics(
  cases: CaseRow[],
  reviewers: Reviewer[],
  range: { from: string; to: string; timeZone: string }
) {
  const toDay = dayIn(range.timeZone);

  const byStatus = Object.fromEntries(CASE_STATUSES.map((s) => [s, 0])) as Record<CaseStatus, number>;
  const byRisk = Object.fromEntries(RISK_BANDS.map((r) => [r, 0])) as Record<RiskBand, number>;
  const trend = new Map(
    daysBetween(range.from, range.to).map((date) => [
      date,
      { date, Low: 0, Medium: 0, High: 0, Pending: 0 },
    ])
  );
  const forgery = new Map(Object.keys(FORGERY_LABELS).map((type) => [type, 0]));
  const pipeline = { completed: 0, failed: 0, processing: 0 };
  const latencies: number[] = [];
  const agreement = { compared: 0, agreed: 0, aiFlagged: 0, aiFlagsOverturned: 0 };
  const perReviewer = new Map(
    reviewers.map((r) => [
      r.id,
      { id: r.id, name: r.name, open: 0, decided: 0, verified: 0, flagged: 0, overturned: 0, hours: [] as number[] },
    ])
  );
  let reports = 0;
  let reviewed = 0;

  for (const c of cases) {
    const band = riskBand(c.riskLevel);
    byRisk[band]++;
    if ((CASE_STATUSES as readonly string[]).includes(c.status)) byStatus[c.status as CaseStatus]++;
    const point = trend.get(toDay(c.createdAt));
    if (point) point[band]++;
    reports += c.reportCount;

    const found = detection(c);
    if (found) forgery.set(found.type, (forgery.get(found.type) ?? 0) + 1);

    const result = latest(c.forgery, (f) => f.createdAt);
    const ms = asRecord(result?.rawOutputJson).latency_ms;
    if (typeof ms === "number" && ms > 0) latencies.push(ms);

    const job = latest(c.jobs, (j) => j.updatedAt);
    if (job?.status === "COMPLETED") pipeline.completed++;
    else if (job?.status === "FAILED") pipeline.failed++;
    else if (job) pipeline.processing++;

    const review = humanReview(c);
    const assignee = c.assignedTo ? perReviewer.get(c.assignedTo) : undefined;
    if (assignee && c.status === "Flagged" && review?.actor !== c.assignedTo) assignee.open++;

    if (!review) continue;
    reviewed++;
    if (review.agreesWithAi !== null) {
      agreement.compared++;
      if (review.agreesWithAi) agreement.agreed++;
      if (aiVerdict(c)!.finalVerdict !== "GENUINE") {
        agreement.aiFlagged++;
        if (review.decision === "Verified") agreement.aiFlagsOverturned++;
      }
    }
    const actor = review.actor ? perReviewer.get(review.actor) : undefined;
    if (actor) {
      actor.decided++;
      if (review.decision === "Verified") actor.verified++;
      else actor.flagged++;
      if (review.agreesWithAi === false) actor.overturned++;
      const start = assignedAt(c, actor.id, review.decidedAt);
      if (start) actor.hours.push((review.decidedAt.getTime() - start.getTime()) / 3_600_000);
    }
  }

  const ratio = (part: number, whole: number) => (whole ? part / whole : null);
  return {
    totals: {
      cases: cases.length,
      averageTrust: average(cases.flatMap((c) => (c.trustScore === null ? [] : [c.trustScore]))),
      reviewed,
      reports,
      averageAnalysisMs: average(latencies),
    },
    byStatus,
    byRisk,
    trend: [...trend.values()],
    forgeryTypes: [...forgery].map(([type, count]) => ({
      type,
      label: FORGERY_LABELS[type] ?? type,
      count,
    })),
    pipeline: {
      ...pipeline,
      successRate: ratio(pipeline.completed, pipeline.completed + pipeline.failed),
    },
    agreement: {
      ...agreement,
      agreementRate: ratio(agreement.agreed, agreement.compared),
      overturnRate: ratio(agreement.aiFlagsOverturned, agreement.aiFlagged),
    },
    reviewers: [...perReviewer.values()]
      .map(({ hours, ...r }) => ({ ...r, averageHours: average(hours) }))
      .sort((a, b) => b.decided - a.decided || a.name.localeCompare(b.name)),
  };
}

/** One CSV cell. Formula characters are neutralised so Excel can't run them. */
export function csvCell(value: string | number | null): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function casesToCsv(cases: CaseRow[], names: Map<string, string>, timeZone: string): string {
  const toDay = dayIn(timeZone);
  const header = [
    "Case ID", "Title", "Created", "Status", "Risk", "Trust score", "Detected forgery",
    "Assigned reviewer", "Reviewer decision", "Agrees with AI", "Reports",
  ];
  const rows = cases.map((c) => {
    const review = humanReview(c);
    return [
      c.id,
      c.title,
      toDay(c.createdAt),
      c.status,
      riskBand(c.riskLevel),
      c.trustScore,
      detection(c)?.label ?? null,
      c.assignedTo ? (names.get(c.assignedTo) ?? null) : null,
      review?.decision ?? null,
      review?.agreesWithAi == null ? null : review.agreesWithAi ? "Yes" : "No",
      c.reportCount,
    ];
  });
  // The BOM makes Excel read the file as UTF-8
  return "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
