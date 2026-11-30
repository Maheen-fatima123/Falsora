/**
 * Module 6.12 — notification event catalogue.
 *
 * Severity is decided here. Message text mirrors
 * decision-engine/modules/notifications.py and is used when that service is
 * unreachable; change both together.
 */

export const SEVERITIES = ["info", "success", "warning", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

export function isSeverity(value: unknown): value is Severity {
  return SEVERITIES.includes(value as Severity);
}

export function severityRank(severity: string): number {
  return SEVERITIES.indexOf(severity as Severity);
}

interface EventDefinition {
  severity: Severity;
  /** Users may switch this event off in their preferences. */
  mutable: boolean;
  text: (caseLabel: string, actor: string, extra: string) => string;
}

const detail = (extra: string) => (extra ? ` (${extra})` : "");

export const NOTIFICATION_EVENTS = {
  // Uploader
  CASE_SUBMITTED: {
    severity: "info",
    mutable: true,
    text: (c) => `Your case ${c} was submitted and analysis has started.`,
  },
  ANALYSIS_COMPLETE: {
    severity: "success",
    mutable: true,
    text: (c, _a, x) => `Analysis of ${c} is complete${detail(x)}.`,
  },
  ANALYSIS_FAILED: {
    severity: "critical",
    mutable: false,
    text: (c, _a, x) =>
      `Analysis of ${c} failed and the case was queued for manual review${detail(x)}.`,
  },
  CASE_FLAGGED: {
    severity: "warning",
    mutable: false,
    text: (c, _a, x) => `Your case ${c} was flagged and needs human review${detail(x)}.`,
  },
  CASE_VERIFIED: {
    severity: "success",
    mutable: false,
    text: (c, a, x) => `Your case ${c} was reviewed by ${a} and verified${detail(x)}.`,
  },
  REVIEW_FLAGGED: {
    severity: "critical",
    mutable: false,
    text: (c, a, x) => `Your case ${c} was reviewed by ${a} and marked as flagged${detail(x)}.`,
  },
  CASE_REOPENED: {
    severity: "info",
    mutable: true,
    text: (c, a, x) => `Case ${c} was reopened by ${a}${detail(x)}.`,
  },
  CASE_ARCHIVED: {
    severity: "info",
    mutable: true,
    text: (c, a) => `Case ${c} was archived by ${a}.`,
  },
  CASE_DELETED: {
    severity: "warning",
    mutable: false,
    text: (c, a) => `Case ${c} was permanently deleted by ${a}.`,
  },
  // Reviewer
  CASE_ASSIGNED: {
    severity: "warning",
    mutable: false,
    text: (c, a) => `Case ${c} was assigned to you for review by ${a}.`,
  },
  CASE_REASSIGNED: {
    severity: "info",
    mutable: true,
    text: (c, a) => `Case ${c} was reassigned to another reviewer by ${a}.`,
  },
  // Administrator
  HIGH_RISK_CASE: {
    severity: "critical",
    mutable: false,
    text: (c, _a, x) => `High-risk case detected: ${c}${detail(x)}.`,
  },
  PIPELINE_FAILED: {
    severity: "critical",
    mutable: false,
    text: (c, _a, x) => `Verification pipeline failed for ${c}${detail(x)}.`,
  },
  // Live sessions (6.13 - 6.16)
  LIVE_HIGH_RISK: {
    severity: "critical",
    mutable: false,
    text: (c, _a, x) =>
      `HIGH-RISK ALERT: live session ${c} may be manipulated${detail(x)}. Review it now.`,
  },
  STREAM_QUALITY_POOR: {
    severity: "warning",
    mutable: true,
    text: (c, _a, x) =>
      `Poor stream quality in live session ${c}${detail(x)}. Scores may be less reliable.`,
  },
} as const satisfies Record<string, EventDefinition>;

export type NotificationEvent = keyof typeof NOTIFICATION_EVENTS;

export function isNotificationEvent(value: unknown): value is NotificationEvent {
  return typeof value === "string" && Object.hasOwn(NOTIFICATION_EVENTS, value);
}

export const MUTABLE_EVENTS = (
  Object.keys(NOTIFICATION_EVENTS) as NotificationEvent[]
).filter((e) => NOTIFICATION_EVENTS[e].mutable);

export function localMessage(
  event: NotificationEvent,
  caseId: string,
  caseTitle: string,
  actor: string,
  extra: string
): string {
  const def: EventDefinition = NOTIFICATION_EVENTS[event];
  return def.text(`'${caseTitle}' (#${caseId.slice(0, 8)})`, actor, extra);
}

/** How the person who triggered an event is described to the recipient. */
export function actorLabel(role: string | null | undefined): string {
  if (role === "Administrator") return "an administrator";
  if (role === "Reviewer") return "a reviewer";
  if (role === "User") return "its owner";
  return "the system";
}
