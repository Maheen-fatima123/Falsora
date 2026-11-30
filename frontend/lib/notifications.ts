/** Shared types and labels for module 6.12 notifications. */

export const NOTIFICATIONS_API = "http://localhost:4000/api/notifications";

export const SEVERITIES = ["info", "success", "warning", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

export type AppNotification = {
  id: string;
  type: string;
  severity: Severity;
  message: string;
  caseId: string | null;
  isRead: boolean;
  createdAt: string;
};

export type NotificationSummary = {
  unread: number;
  latestId: string | null;
  critical: Pick<AppNotification, "id" | "type" | "message" | "caseId">[];
};

export type NotificationPreferences = {
  emailEnabled: boolean;
  emailMinSeverity: Severity;
  mutedTypes: string[];
  mutableTypes: string[];
  emailConfigured: boolean;
};

const TYPE_LABELS: Record<string, string> = {
  CASE_SUBMITTED: "Case submitted",
  ANALYSIS_COMPLETE: "Analysis complete",
  ANALYSIS_FAILED: "Analysis failed",
  CASE_FLAGGED: "Case flagged",
  CASE_VERIFIED: "Case verified",
  REVIEW_FLAGGED: "Flag confirmed by review",
  CASE_REOPENED: "Case reopened",
  CASE_ARCHIVED: "Case archived",
  CASE_DELETED: "Case deleted",
  CASE_ASSIGNED: "Case assigned to you",
  CASE_REASSIGNED: "Case reassigned",
  HIGH_RISK_CASE: "High-risk case",
  PIPELINE_FAILED: "Pipeline failure",
  LIVE_HIGH_RISK: "Live high-risk alert",
  STREAM_QUALITY_POOR: "Poor stream quality",
};

export function notificationLabel(type: string): string {
  return TYPE_LABELS[type] ?? type.replace(/_/g, " ").toLowerCase();
}

export function relativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return "";
  const m = Math.floor(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return new Date(iso).toLocaleString();
}
