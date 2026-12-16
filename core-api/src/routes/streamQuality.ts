import { Router, type Response } from "express";
import { prisma } from "../db";
import type { AuthenticatedRequest } from "../middleware/auth";
import { measureFrame, type FrameMeasurements } from "../media/frameQuality";
import {
  assessQuality,
  monitorFor,
  type QualityMetrics,
} from "../services/streamQuality";
import { notifyLiveAlert } from "../utils/notify";

/**
 * Module 6.15 — mounted at /api/streams/:id/quality, behind requireAuth.
 */
const router = Router({ mergeParams: true });

/** The client samples every 2 s; anything much faster is a bug or abuse. */
const MIN_SAMPLE_GAP_MS = 500;
/** base64 length; keeps the body under express.json's 100 kB limit. */
const MAX_FRAME_CHARS = 90_000;

/** Upper bounds for browser-reported numbers; lower bound is always 0. */
const CLIENT_METRICS = {
  fps: 240,
  width: 10_000,
  height: 10_000,
  latencyMs: 60_000,
  bitrateKbps: 1_000_000,
  packetLossPct: 100,
} as const;

type ClientMetrics = Record<keyof typeof CLIENT_METRICS, number | null>;

function parseClientMetrics(body: Record<string, unknown>): ClientMetrics | string {
  const out = {} as ClientMetrics;
  for (const key of Object.keys(CLIENT_METRICS) as (keyof ClientMetrics)[]) {
    const v = body[key] ?? null;
    if (v === null) {
      out[key] = null;
    } else if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= CLIENT_METRICS[key]) {
      out[key] = v;
    } else {
      return `${key} must be null or a number from 0 to ${CLIENT_METRICS[key]}.`;
    }
  }
  return out;
}

async function loadSession(id: string) {
  return prisma.streamSession.findUnique({
    where: { id },
    include: { caseRef: { select: { id: true, title: true, reporterId: true, assignedTo: true } } },
  });
}

type LoadedSession = NonNullable<Awaited<ReturnType<typeof loadSession>>>;

/** Host, assigned reviewer and administrators may view quality. */
function canView(user: AuthenticatedRequest["user"], session: LoadedSession): boolean {
  if (!user) return false;
  return (
    user.role === "Administrator" ||
    user.userId === session.caseRef.reporterId ||
    user.userId === session.caseRef.assignedTo
  );
}

/**
 * POST /api/streams/:id/quality
 * Submit one sample. Only the host may, because it describes their camera.
 * Body: { fps, width, height, latencyMs, bitrateKbps, packetLossPct, frame? }
 * where frame is a base64 JPEG. The frame is measured and then discarded.
 */
router.post("/", async (req: AuthenticatedRequest, res: Response) => {
  const started = Date.now();
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const client = parseClientMetrics(body);
    if (typeof client === "string") {
      return res.status(400).json({ success: false, message: client });
    }
    const { frame } = body;
    if (frame != null && (typeof frame !== "string" || frame.length > MAX_FRAME_CHARS)) {
      return res.status(400).json({ success: false, message: "frame is too large or invalid." });
    }
    if (frame == null && Object.values(client).every((v) => v === null)) {
      return res.status(400).json({ success: false, message: "The sample is empty." });
    }

    const session = await loadSession(req.params.id as string);
    if (!session) {
      return res.status(404).json({ success: false, message: "Session not found." });
    }
    if (req.user?.userId !== session.caseRef.reporterId) {
      return res
        .status(403)
        .json({ success: false, message: "Only the session host can submit quality samples." });
    }
    if (session.status !== "ACTIVE") {
      return res.status(409).json({ success: false, message: "Session is not active." });
    }
    const monitor = monitorFor(session.id);
    if (monitor.msSinceLast() < MIN_SAMPLE_GAP_MS) {
      return res.status(429).json({ success: false, message: "Samples are arriving too fast." });
    }

    let image: FrameMeasurements | null = null;
    if (frame) {
      try {
        image = await measureFrame(Buffer.from(frame as string, "base64"));
      } catch {
        return res.status(422).json({ success: false, message: "frame is not a readable image." });
      }
    }

    const metrics: QualityMetrics = {
      ...client,
      brightness: image?.brightness ?? null,
      contrast: image?.contrast ?? null,
      sharpness: image?.sharpness ?? null,
    };
    const assessment = assessQuality(metrics);
    const state = monitor.push(assessment);

    await prisma.streamQualityLog.create({
      data: {
        sessionId: session.id,
        fps: metrics.fps,
        width: metrics.width === null ? null : Math.round(metrics.width),
        height: metrics.height === null ? null : Math.round(metrics.height),
        latencyMs: metrics.latencyMs,
        bitrate: metrics.bitrateKbps,
        packetLoss: metrics.packetLossPct,
        brightness: metrics.brightness,
        contrast: metrics.contrast,
        sharpness: metrics.sharpness,
        score: assessment.score,
        level: assessment.level,
        qualityOk: assessment.qualityOk,
        issues: assessment.issues.map((i) => i.code),
      },
    });

    if (state.justDegraded) {
      void notifyLiveAlert({
        event: "STREAM_QUALITY_POOR",
        caseId: session.caseId,
        caseTitle: session.caseRef.title,
        hostUserId: session.caseRef.reporterId,
        reviewerId: null,
        detail: assessment.issues
          .filter((i) => i.severity === "poor")
          .map((i) => i.message.toLowerCase())
          .join(", "),
      });
    }

    return res.status(201).json({
      success: true,
      data: {
        ...assessment,
        metrics,
        degraded: state.degraded,
        // Lets the client separate network delay from processing time
        serverMs: Date.now() - started,
      },
    });
  } catch (error) {
    console.error("Error in POST stream quality:", error);
    return res.status(500).json({ success: false, message: "Failed to record stream quality." });
  }
});

/**
 * GET /api/streams/:id/quality?limit=60
 * Session details, whole-session summary, and the latest samples oldest first.
 */
router.get("/", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const session = await loadSession(req.params.id as string);
    if (!session) {
      return res.status(404).json({ success: false, message: "Session not found." });
    }
    if (!canView(req.user, session)) {
      return res.status(403).json({ success: false, message: "You do not have access to this session." });
    }

    const limit = Math.min(500, Math.max(1, Math.floor(Number(req.query.limit)) || 60));
    const where = { sessionId: session.id };
    const [recent, totals, byLevel] = await Promise.all([
      prisma.streamQualityLog.findMany({ where, orderBy: { timestamp: "desc" }, take: limit }),
      prisma.streamQualityLog.aggregate({
        where,
        _count: { _all: true },
        _avg: { score: true, fps: true, latencyMs: true, bitrate: true, packetLoss: true },
        _min: { score: true },
      }),
      prisma.streamQualityLog.groupBy({ by: ["level"], where, _count: { _all: true } }),
    ]);

    const total = totals._count._all;
    const poor = byLevel.find((l) => l.level === "POOR")?._count._all ?? 0;
    return res.json({
      success: true,
      data: {
        session: {
          id: session.id,
          caseId: session.caseId,
          title: session.caseRef.title,
          status: session.status,
          startedAt: session.startedAt,
          endedAt: session.endedAt,
          isHost: req.user?.userId === session.caseRef.reporterId,
        },
        summary: {
          samples: total,
          averageScore: totals._avg.score,
          lowestScore: totals._min.score,
          poorPercent: total ? (poor / total) * 100 : null,
          averageFps: totals._avg.fps,
          averageLatencyMs: totals._avg.latencyMs,
          averageBitrateKbps: totals._avg.bitrate,
          averagePacketLossPct: totals._avg.packetLoss,
        },
        samples: recent.reverse(),
      },
    });
  } catch (error) {
    console.error("Error in GET stream quality:", error);
    return res.status(500).json({ success: false, message: "Failed to load stream quality." });
  }
});

export default router;
