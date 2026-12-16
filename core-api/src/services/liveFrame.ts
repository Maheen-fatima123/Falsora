/**
 * Live frame client — core-api → ai-engine `/ai/frame/live`
 * (FramePredictor + RollingScoreEngine in one call).
 */

const AI_ENGINE_URL = process.env.AI_ENGINE_URL || "http://localhost:8000";

export interface LiveFrameResult {
  frame_score: {
    session_id: string;
    frame_index: number;
    probability_fake: number;
    // null when no face was detected or the branch isn't loaded on the
    // ai-engine process — same unvalidated, no-in-repo-benchmark branch as
    // the static path's synthetic signal, never a guessed 0/0.5.
    probability_synthetic: number | null;
    authenticity: number;
    face_detected: boolean;
    latency_ms: number;
    quality_ok: boolean;
  };
  rolling: {
    session_id: string;
    rolling_authenticity: number;
    // Mean of whatever buffered frames have probability_synthetic; null
    // when none do. Display-only — never drives risk_state/alert_triggered,
    // same reasoning as ALARM_ELIGIBLE_BRANCHES in verificationPipeline.ts.
    rolling_synthetic: number | null;
    frames_in_buffer: number;
    buffer_capacity: number;
    frames_processed_total: number;
    risk_state: "ok" | "watch" | "high_risk" | "insufficient_data";
    alert_triggered: boolean;
    evidence_paths: string[];
  };
}

export async function scoreLiveFrame(opts: {
  sessionId: string;
  frameIndex: number;
  frameDataBase64: string;
  qualityOk?: boolean;
}): Promise<LiveFrameResult | null> {
  try {
    const res = await fetch(`${AI_ENGINE_URL}/ai/frame/live`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        session_id: opts.sessionId,
        frame_index: opts.frameIndex,
        frame_data: opts.frameDataBase64,
        quality_ok: opts.qualityOk ?? true,
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.warn(`[ai-engine] /ai/frame/live ${res.status}: ${body.slice(0, 200)}`);
      return null;
    }
    return (await res.json()) as LiveFrameResult;
  } catch (err) {
    console.warn("[ai-engine] /ai/frame/live unreachable:", err);
    return null;
  }
}

export async function clearLiveSession(sessionId: string): Promise<void> {
  try {
    await fetch(`${AI_ENGINE_URL}/ai/frame/live/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    /* ignore */
  }
}
