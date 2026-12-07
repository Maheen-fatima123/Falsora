import { Router, type Request, type Response } from "express";
import { prisma } from "../db";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth";
import { notifyLiveAlert } from "../utils/notify";
import { dropMonitor } from "../services/streamQuality";
import { autoAssignReviewer } from "../utils/autoAssign";
import streamQualityRouter from "./streamQuality";

const router = Router();

// Stream quality monitoring (6.15)
router.use("/:id/quality", requireAuth, streamQualityRouter);

/**
 * GET /api/streams
 * Fetch all streams
 */
router.get("/", requireAuth, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const sessions = await prisma.streamSession.findMany({
      include: { caseRef: true },
      orderBy: { startedAt: 'desc' }
    });
    return res.json({ success: true, data: sessions });
  } catch (error) {
    console.error("Error fetching streams:", error);
    return res.status(500).json({ success: false, error: "Failed to fetch streams" });
  }
});

/**
 * POST /api/streams
 * Add a new live stream
 */
router.post("/", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { title } = req.body;
    const sessionTitle = title || "Live Webcam Session - " + new Date().toLocaleTimeString();
    const userId = req.user?.userId || "SYS";
    
    // 1. Create the associated Case
    const newCase = await prisma.case.create({
      data: {
        title: sessionTitle,
        description: "Live webcam session analysis.",
        status: "Analyzing",
        priority: "Medium",
        format: "video/webm",
        reporterId: userId,
      }
    });

    // 2. Create the Stream Session
    const newStream = await prisma.streamSession.create({
      data: {
        caseId: newCase.id,
        hostId: "HOST-001",
        status: "ACTIVE",
      },
      include: { caseRef: true }
    });

    return res.status(201).json({
      success: true,
      message: "Webcam session started successfully.",
      data: newStream,
    });
  } catch (error) {
    console.error("Error creating stream:", error);
    return res.status(500).json({ success: false, message: "Failed to start webcam session." });
  }
});

/**
 * POST /api/streams/:id/end
 * End an active stream session
 */
router.post("/:id/end", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const session = await prisma.streamSession.update({
      where: { id },
      data: {
        status: "ENDED",
        endedAt: new Date(),
      },
      include: { caseRef: true }
    });
    
    dropMonitor(id);

    // The video was not analysed, so a person decides: never auto-Verified (6.9)
    const moved = await prisma.case.updateMany({
      where: { id: session.caseId, status: "Analyzing" },
      data: { status: "Flagged" },
    });
    if (moved.count > 0) {
      await autoAssignReviewer({
        caseId: session.caseId,
        triggeredByUserId: req.user?.userId ?? null,
      });
    }

    return res.json({ success: true, data: session });
  } catch (error) {
    console.error("Error ending stream:", error);
    return res.status(500).json({ success: false, message: "Failed to end stream session." });
  }
});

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
 * Remove a stream
 */
router.delete("/:id", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id as string;
    const session = await prisma.streamSession.findUnique({ where: { id } });
    if (session) {
      // Child rows have RESTRICT foreign keys, so they go first
      await prisma.$transaction([
        prisma.streamQualityLog.deleteMany({ where: { sessionId: id } }),
        prisma.rollingScore.deleteMany({ where: { sessionId: id } }),
        prisma.streamFrame.deleteMany({ where: { sessionId: id } }),
        prisma.streamSession.delete({ where: { id } }),
      ]);
      dropMonitor(id);
      await prisma.case.delete({ where: { id: session.caseId } }).catch(() => {});
    }
    return res.json({ success: true, message: "Session removed." });
  } catch (error) {
    console.error("Error deleting stream:", error);
    return res.status(500).json({ success: false, message: "Failed to delete session." });
  }
});

export default router;
