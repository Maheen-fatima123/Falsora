/**
 * Live session WebSocket (modules 6.13 / 6.14).
 *
 * Path: /ws/live?sessionId=…&token=JWT   (host / reviewer / admin)
 *   or: /ws/live?sessionId=…&invite=TOKEN (guest camera)
 *
 * Client → server: { type: "frame", frameIndex, data (base64 jpeg), qualityOk? }
 *                | { type: "ping" }
 *                | { type: "subscribe" }  // observer — no frames
 * Server → client: { type: "ready" | "preview" | "score" | "alert" | "error" | "ended" | "pong" }
 */

import type { Server as HttpServer, IncomingMessage } from "http";
import { WebSocketServer, WebSocket } from "ws";
import jwt from "jsonwebtoken";
import fs from "fs";
import path from "path";
import { prisma } from "../db";
import { clearLiveSession, scoreLiveFrame } from "../services/liveFrame";
import { notifyCaseEvent } from "../utils/notify";

/**
 * Directory for recorded session frames, only written to when a session's
 * recordEnabled flag is true (opt-in at session creation — see routes/streams.ts).
 * Served statically at /uploads by index.ts.
 */
const RECORDINGS_DIR = path.join(process.cwd(), "uploads", "stream-frames");

const JWT_SECRET = process.env.JWT_SECRET || "super-secret-key-change-in-prod";

type ClientRole = "publisher" | "observer";

interface LiveClient {
  ws: WebSocket;
  sessionId: string;
  role: ClientRole;
  userId?: string;
  /** Snapshotted at connect time — see routes/streams.ts for how it's set. */
  recordEnabled: boolean;
}

interface JwtPayload {
  userId: string;
  email: string;
  role: string;
  permissions?: string[];
}

const rooms = new Map<string, Set<LiveClient>>();

function broadcast(sessionId: string, payload: unknown, except?: WebSocket) {
  const room = rooms.get(sessionId);
  if (!room) return;
  const raw = JSON.stringify(payload);
  for (const client of room) {
    if (client.ws !== except && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(raw);
    }
  }
}

function addClient(client: LiveClient) {
  let room = rooms.get(client.sessionId);
  if (!room) {
    room = new Set();
    rooms.set(client.sessionId, room);
  }
  room.add(client);
}

function removeClient(client: LiveClient) {
  const room = rooms.get(client.sessionId);
  if (!room) return;
  room.delete(client);
  if (room.size === 0) rooms.delete(client.sessionId);
}

function parseQuery(url: string): URLSearchParams {
  const q = url.includes("?") ? url.slice(url.indexOf("?") + 1) : "";
  return new URLSearchParams(q);
}

async function authorizeUpgrade(req: IncomingMessage): Promise<{
  sessionId: string;
  role: ClientRole;
  userId?: string;
  recordEnabled: boolean;
} | null> {
  const params = parseQuery(req.url || "");
  const sessionId = params.get("sessionId");
  if (!sessionId) return null;

  const session = await prisma.streamSession.findUnique({
    where: { id: sessionId },
    include: { caseRef: true },
  });
  if (!session || session.status === "ENDED" || session.status === "ERROR") {
    return null;
  }

  const invite = params.get("invite");
  if (invite) {
    if (!session.inviteToken || invite !== session.inviteToken) return null;
    return { sessionId, role: "publisher", recordEnabled: session.recordEnabled };
  }

  const token = params.get("token");
  if (!token) return null;

  let decoded: JwtPayload;
  try {
    decoded = jwt.verify(token, JWT_SECRET) as JwtPayload;
  } catch {
    return null;
  }

  const isAdmin = decoded.role === "Administrator";
  const isHost = session.hostId === decoded.userId;
  if (isHost || isAdmin) {
    // Host/admin may publish frames (self-check) or observe invite sessions.
    const wantPublish = params.get("mode") !== "observe";
    return {
      sessionId,
      role: wantPublish ? "publisher" : "observer",
      userId: decoded.userId,
      recordEnabled: session.recordEnabled,
    };
  }
  if (decoded.role === "Reviewer") {
    // Reviewers observe only (no camera publish).
    return {
      sessionId,
      role: "observer",
      userId: decoded.userId,
      recordEnabled: session.recordEnabled,
    };
  }
  return null;
}

async function handleFrame(
  client: LiveClient,
  msg: { frameIndex?: number; data?: string; qualityOk?: boolean }
) {
  if (client.role !== "publisher") {
    client.ws.send(JSON.stringify({ type: "error", message: "Observers cannot publish frames" }));
    return;
  }
  if (typeof msg.data !== "string" || typeof msg.frameIndex !== "number") {
    client.ws.send(JSON.stringify({ type: "error", message: "Invalid frame payload" }));
    return;
  }

  // Always mirror guest JPEG to observers so the portal shows the live feed
  // even when AI/ONNX scoring is offline.
  const dataUrl = msg.data.includes(",")
    ? msg.data
    : `data:image/jpeg;base64,${msg.data}`;
  broadcast(
    client.sessionId,
    {
      type: "preview",
      frameIndex: msg.frameIndex,
      data: dataUrl,
    },
    client.ws
  );

  // Strip data-URL prefix if the browser sent one
  const b64 = msg.data.includes(",") ? msg.data.split(",")[1] : msg.data;

  const result = await scoreLiveFrame({
    sessionId: client.sessionId,
    frameIndex: msg.frameIndex,
    frameDataBase64: b64,
    qualityOk: msg.qualityOk ?? true,
  });

  if (!result) {
    client.ws.send(
      JSON.stringify({
        type: "error",
        code: "model_unavailable",
        message:
          "Live frame model unavailable (missing ONNX) or ai-engine unreachable. Static path still works.",
      })
    );
    // Preview already went out — observers still see the camera.
    return;
  }

  const { frame_score: frame, rolling } = result;

  // Persist lightly (every frame score + rolling snapshot). The raw JPEG is
  // only written to disk when the session opted in to recording at creation
  // (recordEnabled) — otherwise nothing beyond these numeric scores is kept.
  let imagePath: string | null = null;
  if (client.recordEnabled) {
    try {
      const dir = path.join(RECORDINGS_DIR, client.sessionId);
      fs.mkdirSync(dir, { recursive: true });
      const filename = `${frame.frame_index}-${Date.now()}.jpg`;
      fs.writeFileSync(path.join(dir, filename), Buffer.from(b64, "base64"));
      imagePath = `/uploads/stream-frames/${client.sessionId}/${filename}`;
    } catch (err) {
      console.warn("Failed to persist recorded frame image:", err);
    }
  }

  try {
    await prisma.streamFrame.create({
      data: {
        sessionId: client.sessionId,
        frameTs: frame.frame_index,
        forgeryScore: frame.probability_fake,
        syntheticScore: frame.probability_synthetic,
        bufferIndex: rolling.frames_in_buffer,
        imagePath,
      },
    });
    await prisma.rollingScore.create({
      data: {
        sessionId: client.sessionId,
        windowStart: Math.max(0, frame.frame_index - rolling.frames_in_buffer + 1),
        windowEnd: frame.frame_index,
        avgScore: rolling.rolling_authenticity,
        avgSynthetic: rolling.rolling_synthetic,
        flagged: rolling.risk_state === "high_risk",
      },
    });
  } catch (err) {
    console.warn("Failed to persist live frame/score:", err);
  }

  const scoreMsg = {
    type: "score",
    frameIndex: frame.frame_index,
    authenticity: frame.authenticity,
    probabilityFake: frame.probability_fake,
    // Fully-AI-generated-face branch — unvalidated, display-only (see
    // liveFrame.ts). null until a face has been seen or if the branch
    // isn't loaded on the ai-engine process.
    probabilitySynthetic: frame.probability_synthetic,
    rollingSynthetic: rolling.rolling_synthetic,
    faceDetected: frame.face_detected,
    latencyMs: frame.latency_ms,
    rollingAuthenticity: rolling.rolling_authenticity,
    riskState: rolling.risk_state,
    framesInBuffer: rolling.frames_in_buffer,
    framesProcessedTotal: rolling.frames_processed_total,
    alertTriggered: rolling.alert_triggered,
  };

  broadcast(client.sessionId, scoreMsg);

  if (rolling.alert_triggered) {
    await prisma.streamSession
      .update({
        where: { id: client.sessionId },
        data: { status: "FLAGGED" },
      })
      .catch(() => {});

    const session = await prisma.streamSession.findUnique({
      where: { id: client.sessionId },
      include: { caseRef: true },
    });
    if (session?.caseRef) {
      await prisma.case
        .update({
          where: { id: session.caseId },
          data: {
            status: "Flagged",
            riskLevel: "High",
            trustScore: rolling.rolling_authenticity,
          },
        })
        .catch(() => {});

      const reviewerId = session.caseRef.assignedTo;
      if (reviewerId) {
        await notifyCaseEvent({
          event: "CASE_FLAGGED",
          caseId: session.caseId,
          caseTitle: session.caseRef.title,
          targetUserId: reviewerId,
          extra: `Live HIGH-RISK (authenticity ${(rolling.rolling_authenticity * 100).toFixed(0)}%)`,
        });
      } else {
        // Notify all reviewers if unassigned
        const reviewers = await prisma.user.findMany({
          where: { role: { name: "Reviewer" }, isActive: true },
          select: { id: true },
          take: 10,
        });
        for (const r of reviewers) {
          await notifyCaseEvent({
            event: "CASE_FLAGGED",
            caseId: session.caseId,
            caseTitle: session.caseRef.title,
            targetUserId: r.id,
            extra: `Live HIGH-RISK (authenticity ${(rolling.rolling_authenticity * 100).toFixed(0)}%)`,
          });
        }
      }
    }

    broadcast(client.sessionId, {
      type: "alert",
      riskState: "high_risk",
      rollingAuthenticity: rolling.rolling_authenticity,
      evidencePaths: rolling.evidence_paths,
    });
  }
}

export function attachLiveWebSocket(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ server, path: "/ws/live" });

  wss.on("connection", (ws, req) => {
    let client: LiveClient | null = null;

    void (async () => {
      const auth = await authorizeUpgrade(req);
      if (!auth) {
        ws.send(JSON.stringify({ type: "error", message: "Unauthorized" }));
        ws.close(4401, "Unauthorized");
        return;
      }
      client = {
        ws,
        sessionId: auth.sessionId,
        role: auth.role,
        userId: auth.userId,
        recordEnabled: auth.recordEnabled,
      };
      addClient(client);
      ws.send(
        JSON.stringify({
          type: "ready",
          sessionId: auth.sessionId,
          role: auth.role,
        })
      );
    })();

    ws.on("message", (raw) => {
      if (!client) return;
      let msg: { type?: string; frameIndex?: number; data?: string; qualityOk?: boolean };
      try {
        msg = JSON.parse(String(raw));
      } catch {
        ws.send(JSON.stringify({ type: "error", message: "Invalid JSON" }));
        return;
      }

      if (msg.type === "ping") {
        ws.send(JSON.stringify({ type: "pong" }));
        return;
      }
      if (msg.type === "frame") {
        void handleFrame(client, msg);
        return;
      }
      if (msg.type === "subscribe") {
        // already in room as observer
        return;
      }
    });

    ws.on("close", () => {
      if (client) removeClient(client);
    });
  });

  return wss;
}

/** Call when a session is ended via REST so observers get an ended event. */
export async function notifySessionEnded(sessionId: string) {
  broadcast(sessionId, { type: "ended", sessionId });
  await clearLiveSession(sessionId);
  const room = rooms.get(sessionId);
  if (room) {
    for (const c of room) {
      try {
        c.ws.close(1000, "Session ended");
      } catch {
        /* ignore */
      }
    }
    rooms.delete(sessionId);
  }
}
