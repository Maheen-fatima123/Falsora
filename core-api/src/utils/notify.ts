import { prisma } from "../db";
import { formatNotification } from "../services/decisionEngine";
import { sendNotificationEmail } from "../services/email";
import {
  localMessage,
  NOTIFICATION_EVENTS,
  severityRank,
  type NotificationEvent,
  type Severity,
} from "./notificationEvents";

type Recipient = string | null | undefined;

export interface CaseEventOptions {
  event: NotificationEvent;
  caseId: string;
  caseTitle: string;
  actor?: string;
  extra?: string;
  /** Overrides the event's default severity. */
  severity?: Severity;
  /** Skip a recipient who already got this event for this case this recently. */
  dedupeMs?: number;
  /** False when the case row no longer exists (deleted cases). */
  linkCase?: boolean;
}

/**
 * Persist an in-app notification for each recipient (module 6.12) and email
 * those who opted in. Empty and repeated recipients are ignored, as is
 * `excludeUserId` (normally whoever caused the event). Never throws: a
 * notification failure must not break the case workflow.
 */
export async function notifyUsers(
  recipients: Recipient[],
  opts: CaseEventOptions,
  excludeUserId?: string | null
): Promise<void> {
  try {
    const ids = [...new Set(recipients)].filter(
      (id): id is string => !!id && id !== excludeUserId
    );
    if (ids.length === 0) return;

    const users = await prisma.user.findMany({
      where: { id: { in: ids }, isActive: true },
      select: { id: true, email: true, notificationPreference: true },
    });

    const severity = opts.severity ?? NOTIFICATION_EVENTS[opts.event].severity;
    const caseId = opts.linkCase === false ? null : opts.caseId;
    const canMute = NOTIFICATION_EVENTS[opts.event].mutable;

    let alreadyTold = new Set<string>();
    if (opts.dedupeMs && caseId) {
      const recent = await prisma.notification.findMany({
        where: {
          caseId,
          type: opts.event,
          userId: { in: ids },
          createdAt: { gte: new Date(Date.now() - opts.dedupeMs) },
        },
        select: { userId: true },
      });
      alreadyTold = new Set(recent.map((n) => n.userId));
    }

    const targets = users.filter(
      (u) =>
        !alreadyTold.has(u.id) &&
        !(canMute && u.notificationPreference?.mutedTypes.includes(opts.event))
    );
    if (targets.length === 0) return;

    const actor = opts.actor ?? "the system";
    const template = await formatNotification({
      event: opts.event,
      case_id: opts.caseId,
      case_title: opts.caseTitle,
      actor,
      ...(opts.extra ? { extra: opts.extra } : {}),
    });
    const message =
      template?.message ??
      localMessage(opts.event, opts.caseId, opts.caseTitle, actor, opts.extra ?? "");

    await prisma.notification.createMany({
      data: targets.map((u) => ({
        userId: u.id,
        caseId,
        type: opts.event,
        severity,
        message,
      })),
    });

    for (const u of targets) {
      const pref = u.notificationPreference;
      if (pref?.emailEnabled && severityRank(severity) >= severityRank(pref.emailMinSeverity)) {
        void sendNotificationEmail({ to: u.email, type: opts.event, severity, message, caseId });
      }
    }
  } catch (err) {
    console.warn("[6.12] notifyUsers failed:", err);
  }
}

/** Notify a single user about a case event (6.9 / 6.12). */
export async function notifyCaseEvent(
  opts: CaseEventOptions & { targetUserId: string }
): Promise<void> {
  const { targetUserId, ...event } = opts;
  await notifyUsers([targetUserId], event);
}

async function activeAdminIds(): Promise<string[]> {
  const admins = await prisma.user.findMany({
    where: { isActive: true, role: { name: "Administrator" } },
    select: { id: true },
  });
  return admins.map((a) => a.id);
}

/** Notify every active administrator. */
export async function notifyAdmins(
  opts: CaseEventOptions,
  excludeUserId?: string | null
): Promise<void> {
  try {
    await notifyUsers(await activeAdminIds(), opts, excludeUserId);
  } catch (err) {
    console.warn("[6.12] notifyAdmins failed:", err);
  }
}

/** Live analysis repeats every few frames; one alert a minute is enough. */
const LIVE_ALERT_COOLDOWN_MS = 60_000;

/**
 * Live-session alert (6.12 for 6.13 - 6.16). The live frame handler should call
 * this when RollingScoreState.alert_triggered is true, or when 6.15 reports
 * degraded quality. High risk goes to the host plus the assigned reviewer (the
 * administrators when nobody is assigned); quality goes to the host, the only
 * person who can fix it.
 */
export async function notifyLiveAlert(opts: {
  event: "LIVE_HIGH_RISK" | "STREAM_QUALITY_POOR";
  caseId: string;
  caseTitle: string;
  hostUserId: string | null;
  reviewerId: string | null;
  detail?: string;
}): Promise<void> {
  try {
    const reviewers =
      opts.event === "STREAM_QUALITY_POOR"
        ? []
        : opts.reviewerId
          ? [opts.reviewerId]
          : await activeAdminIds();
    await notifyUsers([opts.hostUserId, ...reviewers], {
      event: opts.event,
      caseId: opts.caseId,
      caseTitle: opts.caseTitle,
      dedupeMs: LIVE_ALERT_COOLDOWN_MS,
      ...(opts.detail ? { extra: opts.detail } : {}),
    });
  } catch (err) {
    console.warn("[6.12] notifyLiveAlert failed:", err);
  }
}
