/** Shared types and helpers for module 6.11. */

export const ANALYTICS_API = "http://localhost:4000/api/analytics";

export const RISK_BANDS = ["Low", "Medium", "High", "Pending"] as const;
export type RiskBand = (typeof RISK_BANDS)[number];
export const CASE_STATUSES = ["Analyzing", "Flagged", "Verified", "Archived"] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

/** Status colours: they mean good / warning / critical, and always carry a label. */
export const RISK_COLOR: Record<RiskBand, string> = {
  Low: "#0aac23",
  Medium: "#fbb315",
  High: "#dc3c3d",
  Pending: "#888888",
};

export type Filters = { from: string; to: string; status: string; risk: string };

export type TrendPoint = { date: string } & Record<RiskBand, number>;

export type ReviewerStats = {
  id: string;
  name: string;
  open: number;
  decided: number;
  verified: number;
  flagged: number;
  overturned: number;
  averageHours: number | null;
};

export type Analytics = {
  filters: { from: string; to: string; timeZone: string; status: string | null; risk: string | null };
  previousCases: number;
  totals: {
    cases: number;
    averageTrust: number | null;
    reviewed: number;
    reports: number;
    averageAnalysisMs: number | null;
  };
  byStatus: Record<CaseStatus, number>;
  byRisk: Record<RiskBand, number>;
  trend: TrendPoint[];
  forgeryTypes: { type: string; label: string; count: number }[];
  pipeline: { completed: number; failed: number; processing: number; successRate: number | null };
  agreement: {
    compared: number;
    agreed: number;
    aiFlagged: number;
    aiFlagsOverturned: number;
    agreementRate: number | null;
    overturnRate: number | null;
  };
  reviewers: ReviewerStats[];
};

export type HistoryPoint = {
  date: string;
  total_cases?: number;
  flagged_cases?: number;
  verified_cases?: number;
  high_risk_cases?: number;
  average_trust?: number;
};

/** Local calendar day, yyyy-mm-dd. */
export function localDay(daysAgo = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function filterQuery(f: Filters): string {
  const params = new URLSearchParams({
    from: f.from,
    to: f.to,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  if (f.status) params.set("status", f.status);
  if (f.risk) params.set("risk", f.risk);
  return `?${params}`;
}

const MAX_COLUMNS = 45;

/** Long ranges are shown as 7-day columns so each one stays readable. */
export function trendColumns(trend: TrendPoint[]): { points: TrendPoint[]; weekly: boolean } {
  if (trend.length <= MAX_COLUMNS) return { points: trend, weekly: false };
  const points: TrendPoint[] = [];
  trend.forEach((day, i) => {
    if (i % 7 === 0) {
      points.push({ ...day });
      return;
    }
    const week = points[points.length - 1];
    for (const band of RISK_BANDS) week[band] += day[band];
  });
  return { points, weekly: true };
}

export function percent(value: number | null): string {
  return value === null ? "—" : `${Math.round(value * 100)}%`;
}

export function duration(hours: number | null): string {
  if (hours === null) return "—";
  if (hours * 60 < 1) return "< 1 min";
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${hours.toFixed(1)} h`;
  return `${(hours / 24).toFixed(1)} days`;
}

export function seconds(ms: number | null): string {
  return ms === null ? "—" : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** How the case count compares with the previous period of equal length. */
export function comparison(current: number, previous: number): string {
  if (previous === 0) return "none in the previous period";
  const change = Math.round(((current - previous) / previous) * 100);
  return `${change > 0 ? "+" : ""}${change}% vs previous period (${previous})`;
}
