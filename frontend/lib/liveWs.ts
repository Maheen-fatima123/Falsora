/** Helpers for live session WebSocket (core-api /ws/live). */

const API = process.env.NEXT_PUBLIC_API_URL?.replace(/\/api$/, "") || "http://localhost:4000";

export function liveWsUrl(opts: {
  sessionId: string;
  token?: string;
  invite?: string;
  mode?: "publish" | "observe";
}): string {
  const base = API.replace(/^http/, "ws");
  const params = new URLSearchParams({ sessionId: opts.sessionId });
  if (opts.invite) params.set("invite", opts.invite);
  if (opts.token) params.set("token", opts.token);
  if (opts.mode === "observe") params.set("mode", "observe");
  return `${base}/ws/live?${params.toString()}`;
}

export async function fetchWsTicket(): Promise<string | null> {
  try {
    const res = await fetch(`${API}/api/auth/ws-ticket`, {
      credentials: "include",
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.token || null;
  } catch {
    return null;
  }
}

export type LiveScoreMessage = {
  type: "score";
  frameIndex: number;
  authenticity: number;
  probabilityFake: number;
  // Fully-AI-generated-face branch — unvalidated, no in-repo benchmark, and
  // a confirmed false-positive on real photos (see core-api's liveFrame.ts).
  // null until a face has been seen on this session or if the branch isn't
  // loaded on the ai-engine process — never a guessed 0/0.5.
  probabilitySynthetic: number | null;
  rollingSynthetic: number | null;
  faceDetected: boolean;
  latencyMs: number;
  rollingAuthenticity: number;
  riskState: "ok" | "watch" | "high_risk" | "insufficient_data";
  framesInBuffer: number;
  framesProcessedTotal: number;
  alertTriggered: boolean;
};

export function riskLabel(state: string | undefined): string {
  switch (state) {
    case "ok":
      return "OK";
    case "watch":
      return "WATCH";
    case "high_risk":
      return "HIGH-RISK";
    case "insufficient_data":
      return "Warming up…";
    default:
      return "—";
  }
}

export function riskClass(state: string | undefined): string {
  switch (state) {
    case "ok":
      return "bg-emerald-500/20 text-emerald-400 border-emerald-500/40";
    case "watch":
      return "bg-amber-500/20 text-amber-400 border-amber-500/40";
    case "high_risk":
      return "bg-red-500/20 text-red-400 border-red-500/40";
    default:
      return "bg-muted text-muted-foreground border-border";
  }
}
