import { Router, type Response } from "express";
import { prisma } from "../db";
import { requireRole, type AuthenticatedRequest } from "../middleware/auth";
import { isEmailConfigured } from "../services/email";
import { notifyUsers } from "../utils/notify";
import {
  isNotificationEvent,
  isSeverity,
  MUTABLE_EVENTS,
} from "../utils/notificationEvents";

/**
 * Module 6.12 — every query here is scoped to the signed-in user. A
 * notification that belongs to someone else behaves as if it doesn't exist.
 * Mounted behind requireAuth.
 */
const router = Router();

const DEFAULT_PAGE = 20;
const MAX_PAGE = 100;

function fail(res: Response, where: string, error: unknown, message: string) {
  console.error(`Error in ${where}:`, error);
  return res.status(500).json({ success: false, message });
}

/**
 * GET /api/notifications?unread=true&severity=critical&limit=20&cursor=<id>
 */
router.get("/", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    const { unread, severity, cursor } = req.query;
    const limit = Math.min(
      MAX_PAGE,
      Math.max(1, Math.floor(Number(req.query.limit)) || DEFAULT_PAGE)
    );

    if (severity !== undefined && !isSeverity(severity)) {
      return res.status(400).json({ success: false, message: "Unknown severity." });
    }

    const rows = await prisma.notification.findMany({
      where: {
        userId,
        ...(unread === "true" ? { isRead: false } : {}),
        ...(severity ? { severity } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(typeof cursor === "string" && cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const page = rows.slice(0, limit);
    return res.json({
      success: true,
      data: page,
      nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
    });
  } catch (error) {
    return fail(res, "GET /api/notifications", error, "Failed to fetch notifications.");
  }
});

/**
 * GET /api/notifications/summary
 * Small payload polled by every dashboard page: badge count, newest id (so the
 * list knows when to reload) and recent unread critical alerts for pop-ups.
 */
router.get("/summary", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    const [unread, latest, critical] = await Promise.all([
      prisma.notification.count({ where: { userId, isRead: false } }),
      prisma.notification.findFirst({
        where: { userId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true },
      }),
      prisma.notification.findMany({
        where: { userId, isRead: false, severity: "critical" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 5,
        select: { id: true, type: true, message: true, caseId: true },
      }),
    ]);
    return res.json({
      success: true,
      data: { unread, latestId: latest?.id ?? null, critical },
    });
  } catch (error) {
    return fail(res, "GET /api/notifications/summary", error, "Failed to fetch summary.");
  }
});

/**
 * GET /api/notifications/preferences
 */
router.get("/preferences", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const pref = await prisma.notificationPreference.findUnique({
      where: { userId: req.user!.userId },
    });
    return res.json({
      success: true,
      data: {
        emailEnabled: pref?.emailEnabled ?? false,
        emailMinSeverity: pref?.emailMinSeverity ?? "critical",
        mutedTypes: pref?.mutedTypes ?? [],
        mutableTypes: MUTABLE_EVENTS,
        emailConfigured: isEmailConfigured(),
      },
    });
  } catch (error) {
    return fail(res, "GET /api/notifications/preferences", error, "Failed to load preferences.");
  }
});

/**
 * PUT /api/notifications/preferences
 * Body: { emailEnabled, emailMinSeverity, mutedTypes }
 */
router.put("/preferences", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.userId;
    const { emailEnabled, emailMinSeverity, mutedTypes } = req.body ?? {};

    if (
      typeof emailEnabled !== "boolean" ||
      !isSeverity(emailMinSeverity) ||
      !Array.isArray(mutedTypes) ||
      !mutedTypes.every((t) => MUTABLE_EVENTS.includes(t))
    ) {
      return res.status(400).json({
        success: false,
        message:
          "emailEnabled (boolean), emailMinSeverity and mutedTypes (types that can be muted) are required.",
      });
    }

    const data = { emailEnabled, emailMinSeverity, mutedTypes: [...new Set(mutedTypes)] };
    await prisma.notificationPreference.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    return res.json({ success: true, data });
  } catch (error) {
    return fail(res, "PUT /api/notifications/preferences", error, "Failed to save preferences.");
  }
});

/**
 * POST /api/notifications/read-all
 */
router.post("/read-all", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { count } = await prisma.notification.updateMany({
      where: { userId: req.user!.userId, isRead: false },
      data: { isRead: true },
    });
    return res.json({ success: true, data: { updated: count } });
  } catch (error) {
    return fail(res, "POST /api/notifications/read-all", error, "Failed to mark all as read.");
  }
});

/**
 * POST /api/notifications/case-event
 * Manually send a case notification. Administrators only.
 * Body: { event, case_id, target_user_id, actor?, extra? }
 */
router.post(
  "/case-event",
  requireRole("Administrator"),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { event, case_id, target_user_id, actor, extra } = req.body ?? {};

      if (
        !isNotificationEvent(event) ||
        typeof case_id !== "string" ||
        typeof target_user_id !== "string"
      ) {
        return res.status(400).json({
          success: false,
          message: "A known event, case_id and target_user_id are required.",
        });
      }

      const [dbCase, target] = await Promise.all([
        prisma.case.findUnique({ where: { id: case_id }, select: { title: true } }),
        prisma.user.findFirst({
          where: { id: target_user_id, isActive: true },
          select: { id: true },
        }),
      ]);
      if (!dbCase || !target) {
        return res
          .status(404)
          .json({ success: false, message: "Case or target user not found." });
      }

      await notifyUsers([target.id], {
        event,
        caseId: case_id,
        caseTitle: dbCase.title,
        ...(typeof actor === "string" && actor ? { actor } : {}),
        ...(typeof extra === "string" && extra ? { extra } : {}),
      });
      return res.status(202).json({ success: true, message: "Notification queued." });
    } catch (error) {
      return fail(res, "POST /api/notifications/case-event", error, "Failed to create notification.");
    }
  }
);

/**
 * POST /api/notifications/:id/read
 */
router.post("/:id/read", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { count } = await prisma.notification.updateMany({
      where: { id: req.params.id as string, userId: req.user!.userId },
      data: { isRead: true },
    });
    if (count === 0) {
      return res.status(404).json({ success: false, message: "Notification not found." });
    }
    return res.json({ success: true });
  } catch (error) {
    return fail(res, "POST /api/notifications/:id/read", error, "Failed to mark as read.");
  }
});

/**
 * DELETE /api/notifications/:id
 */
router.delete("/:id", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { count } = await prisma.notification.deleteMany({
      where: { id: req.params.id as string, userId: req.user!.userId },
    });
    if (count === 0) {
      return res.status(404).json({ success: false, message: "Notification not found." });
    }
    return res.json({ success: true });
  } catch (error) {
    return fail(res, "DELETE /api/notifications/:id", error, "Failed to delete notification.");
  }
});

export default router;
