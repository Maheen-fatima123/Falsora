import { Router, type Response } from "express";
import crypto from "crypto";
import { prisma } from "../db";
import {
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from "../middleware/auth";
import { notifySessionEnded } from "../ws/liveSession";
import { notifyLiveAlert } from "../utils/notify";
import { dropMonitor } from "../services/streamQuality";
import { autoAssignReviewer } from "../utils/autoAssign";
import streamQualityRouter from "./streamQuality";

const router = Router();

// Stream quality monitoring (6.15)
router.use("/:id/quality", requireAuth, streamQualityRouter);

function frontendOrigin(): string {
  return process.env.FRONTEND_URL || "http://localhost:3000";
}

function inviteUrl(token: string): string {
  return `${frontendOrigin()}/live/join/${token}`;
}

/**
 * Role-scoped session query:
 * - Admin: all sessions
 * - User: sessions they host
 * - Reviewer: live/flagged feeds + assigned cases + recent history
 *   (ENDED alone used to hide everything after a host clicked End —
 *    Monitor looked empty even though sessions existed.)
 */
async function sessionsForUser(user: {
  userId: string;
  role: string;
}) {
  if (user.role === "Administrator") {
    return prisma.streamSession.findMany({
      include: { caseRef: true },
      orderBy: { startedAt: "desc" },
    });
  }
  if (user.role === "User") {
    return prisma.streamSession.findMany({
      where: { hostId: user.userId },
      include: { caseRef: true },
      orderBy: { startedAt: "desc" },
    });
  }
  // Reviewer monitor: anything live/flagged, anything on their queue,
  // plus recent ended sessions so the board is not a blank void after tests.
  const recentCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  return prisma.streamSession.findMany({
    where: {
      OR: [
        { status: { in: ["ACTIVE", "FLAGGED"] } },
        { caseRef: { assignedTo: user.userId } },
        { caseRef: { status: "Flagged" } },
        { status: "ENDED", startedAt: { gte: recentCutoff } },
      ],
    },
    include: { caseRef: true },
    orderBy: { startedAt: "desc" },
    take: 50,
  });
}

function canAccessSession(
  user: { userId: string; role: string },
  session: { hostId: string; status: string; caseRef?: { assignedTo: string | null; status: string } | null }
): boolean {
  if (user.role === "Administrator") return true;
  if (user.role === "User") return session.hostId === user.userId;
  if (user.role === "Reviewer") {
    // Reviewers may open any session they can see on Live Monitor
    // (live, flagged, assigned, or recent ended history).
    return true;
  }
  return false;
}

/**
 * GET /api/streams
 */
router.get(
  "/",
  requireAuth,
  requirePermission("streams:read"),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const sessions = await sessionsForUser(req.user!);
      const data = sessions.map((s) => ({
        ...s,
        inviteUrl: s.inviteToken ? inviteUrl(s.inviteToken) : null,
      }));
      return res.json({ success: true, data });
    } catch (error) {
      console.error("Error fetching streams:", error);
      return res.status(500).json({ success: false, error: "Failed to fetch streams" });
    }
  }
);

/**
 * Public metadata for guest join page (no auth).
 * GET /api/streams/join/:token — must be registered before /:id
 */
router.get("/join/:token", async (req, res: Response) => {
  try {
    const token = req.params.token as string;
    const session = await prisma.streamSession.findUnique({
      where: { inviteToken: token },
      include: { caseRef: { select: { id: true, title: true, status: true } } },
    });
    if (!session) {
      return res.status(404).json({ success: false, error: "Invalid invite link" });
    }
    if (session.status === "ENDED" || session.status === "ERROR") {
      return res.status(410).json({ success: false, error: "Session has ended" });
    }
    return res.json({
      success: true,
      data: {
        sessionId: session.id,
        title: session.caseRef?.title || "Live verification",
        status: session.status,
        inviteToken: session.inviteToken,
      },
    });
  } catch (error) {
    console.error("Error resolving invite:", error);
    return res.status(500).json({ success: false, error: "Failed to resolve invite" });
  }
});

/**
 * GET /api/streams/:id
 */
router.get(
  "/:id",
  requireAuth,
  requirePermission("streams:read"),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = req.params.id as string;
      const session = await prisma.streamSession.findUnique({
        where: { id },
        include: {
          caseRef: true,
          rollingScores: { orderBy: { windowEnd: "desc" }, take: 20 },
          // Only populated when recordEnabled was set at session start —
          // see handleFrame() in ws/liveSession.ts.
          frames: {
            where: { imagePath: { not: null } },
            orderBy: { frameTs: "asc" },
            select: { id: true, frameTs: true, imagePath: true, forgeryScore: true },
          },
        },
      });
      if (!session) {
        return res.status(404).json({ success: false, error: "Session not found" });
      }
      if (!canAccessSession(req.user!, session)) {
        return res.status(403).json({ success: false, error: "Access denied" });
      }
      return res.json({
        success: true,
        data: {
          ...session,
          inviteUrl: session.inviteToken ? inviteUrl(session.inviteToken) : null,
        },
      });
    } catch (error) {
      console.error("Error fetching stream:", error);
      return res.status(500).json({ success: false, error: "Failed to fetch session" });
    }
  }
);

/**
 * POST /api/streams — start session (User / Admin)
 */
router.post(
  "/",
  requireAuth,
  requirePermission("streams:start"),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { title, mode, record } = req.body as {
        title?: string;
        mode?: "self" | "invite";
        record?: boolean;
      };
      const sessionTitle =
        (title && String(title).trim()) ||
        "Live Webcam Session - " + new Date().toLocaleTimeString();
      const userId = req.user!.userId;
      const inviteToken = crypto.randomBytes(24).toString("hex");

      const newCase = await prisma.case.create({
        data: {
          title: sessionTitle,
          description:
            mode === "invite"
              ? "Live webcam verification via invite link."
              : "Live webcam self-verification session.",
          status: "Analyzing",
          priority: "Medium",
          format: "video/webm",
          reporterId: userId,
          createdBy: userId,
        },
      });

      const newStream = await prisma.streamSession.create({
        data: {
          caseId: newCase.id,
          hostId: userId,
          inviteToken,
          status: "ACTIVE",
          recordEnabled: record === true,
        },
        include: { caseRef: true },
      });

      return res.status(201).json({
        success: true,
        message: "Live session started.",
        data: {
          ...newStream,
          inviteUrl: inviteUrl(inviteToken),
          mode: mode === "invite" ? "invite" : "self",
        },
      });
    } catch (error) {
      console.error("Error creating stream:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to start webcam session.",
      });
    }
  }
);

/**
 * POST /api/streams/:id/end
 */
router.post(
  "/:id/end",
  requireAuth,
  requirePermission(["streams:start", "streams:manage"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = req.params.id as string;
      const existing = await prisma.streamSession.findUnique({
        where: { id },
        include: { caseRef: true },
      });
      if (!existing) {
        return res.status(404).json({ success: false, message: "Session not found" });
      }

      const isHost = existing.hostId === req.user!.userId;
      const isAdmin = req.user!.role === "Administrator";
      if (!isHost && !isAdmin) {
        return res.status(403).json({ success: false, message: "Only host or admin can end session" });
      }

      // Rolling score gives a risk signal, but ending a live session always
      // goes to review — it is never auto-Verified (6.9/6.12 policy).
      const lastRoll = await prisma.rollingScore.findFirst({
        where: { sessionId: id },
        orderBy: { windowEnd: "desc" },
      });

      let riskLevel = "Medium";
      let trustScore: number | null = null;
      if (lastRoll) {
        trustScore = lastRoll.avgScore;
        riskLevel =
          lastRoll.flagged || lastRoll.avgScore < 0.35
            ? "High"
            : lastRoll.avgScore < 0.6
              ? "Medium"
              : "Low";
      }

      const session = await prisma.streamSession.update({
        where: { id },
        data: {
          status: "FLAGGED",
          endedAt: new Date(),
        },
        include: { caseRef: true },
      });

      dropMonitor(id);

      // A person's decision made while the session ran is kept.
      const moved = await prisma.case.updateMany({
        where: { id: session.caseId, status: "Analyzing" },
        data: { status: "Flagged", riskLevel, trustScore, closedAt: new Date() },
      });
      if (moved.count > 0) {
        await autoAssignReviewer({
          caseId: session.caseId,
          triggeredByUserId: req.user?.userId ?? null,
        });
      }

      await notifySessionEnded(id);

      return res.json({
        success: true,
        data: {
          ...session,
          // Fully-AI-generated-face branch over the session, display-only —
          // never folded into riskLevel/trustScore above, same reasoning as
          // ALARM_ELIGIBLE_BRANCHES in verificationPipeline.ts (unvalidated
          // checkpoint, confirmed false-positive on real photos).
          finalSyntheticScore: lastRoll?.avgSynthetic ?? null,
        },
      });
    } catch (error) {
      console.error("Error ending stream:", error);
      return res.status(500).json({ success: false, message: "Failed to end stream session." });
    }
  }
);

/**
 * POST /api/streams/:id/alerts
 * Raise a live-session alert (6.12). Host or administrator only.
 * Body: { event: "LIVE_HIGH_RISK" | "STREAM_QUALITY_POOR", detail?: string }
 */
router.post("/:id/alerts", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { event, detail } = req.body ?? {};
    if (event !== "LIVE_HIGH_RISK" && event !== "STREAM_QUALITY_POOR") {
      return res.status(400).json({
        success: false,
        message: "event must be LIVE_HIGH_RISK or STREAM_QUALITY_POOR.",
      });
    }

    const session = await prisma.streamSession.findUnique({
      where: { id: req.params.id as string },
      include: { caseRef: true },
    });
    if (!session) {
      return res.status(404).json({ success: false, message: "Session not found." });
    }

    // StreamSession.hostId is still a placeholder; the case reporter is the host.
    const hostUserId = session.caseRef.reporterId;
    if (req.user?.role !== "Administrator" && req.user?.userId !== hostUserId) {
      return res.status(403).json({ success: false, message: "Not your session." });
    }
    if (session.status !== "ACTIVE") {
      return res.status(409).json({ success: false, message: "Session is not active." });
    }

    await notifyLiveAlert({
      event,
      caseId: session.caseId,
      caseTitle: session.caseRef.title,
      hostUserId,
      reviewerId: session.caseRef.assignedTo,
      ...(typeof detail === "string" && detail ? { detail: detail.slice(0, 120) } : {}),
    });
    return res.status(202).json({ success: true, message: "Alert queued." });
  } catch (error) {
    console.error("Error raising stream alert:", error);
    return res.status(500).json({ success: false, message: "Failed to raise alert." });
  }
});

/**
 * DELETE /api/streams/:id
 */
router.delete(
  "/:id",
  requireAuth,
  requirePermission(["streams:start", "streams:manage"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = req.params.id as string;
      const session = await prisma.streamSession.findUnique({ where: { id } });
      if (!session) {
        return res.status(404).json({ success: false, message: "Session not found" });
      }
      const isHost = session.hostId === req.user!.userId;
      const isAdmin = req.user!.role === "Administrator";
      if (!isHost && !isAdmin) {
        return res.status(403).json({ success: false, message: "Access denied" });
      }

      // Kick WS clients first so guest/host UIs stop the camera immediately.
      await notifySessionEnded(id);

      // Child rows have RESTRICT foreign keys, so they go first
      await prisma.$transaction([
        prisma.streamQualityLog.deleteMany({ where: { sessionId: id } }),
        prisma.rollingScore.deleteMany({ where: { sessionId: id } }),
        prisma.streamFrame.deleteMany({ where: { sessionId: id } }),
        prisma.streamSession.delete({ where: { id } }),
      ]);
      dropMonitor(id);
      await prisma.case.delete({ where: { id: session.caseId } }).catch(() => {});

      return res.json({ success: true, message: "Session removed." });
    } catch (error) {
      console.error("Error deleting stream:", error);
      return res.status(500).json({ success: false, message: "Failed to delete session." });
    }
  }
);

export default router;
