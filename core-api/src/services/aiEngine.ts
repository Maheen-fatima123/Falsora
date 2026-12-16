/**
 * AI Engine Client — core-api → ai-engine (port 8000)
 *
 * Wraps the M9 static-analysis endpoint (`/ai/forgery/analyze`) that runs
 * the real deepfake + tampering models and, optionally, Grad-CAM
 * interpretability.
 */

const AI_ENGINE_URL = process.env.AI_ENGINE_URL || "http://localhost:8000";

// ---------------------------------------------------------------------------
// Types (mirror falsora_ai.contracts — ForgeryResult / Explanation)
// ---------------------------------------------------------------------------

export interface DeepfakeSignal {
  probability_fake: number;
  authenticity: number;
  model_name: string;
  model_version: string;
  input_size: number;
  quantized: boolean;
}

export interface TamperingSignal {
  probability_tampered: number;
  ela_score: number | null;
  residual_score: number | null;
  model_name: string;
  model_version: string;
}

export interface SyntheticSignal {
  probability_synthetic: number;
  model_name: string;
  model_version: string;
  external_model: boolean;
}

export interface ForgeryResultPayload {
  result_id: string;
  case_id: string | null;
  mode: string;
  face_detected: boolean;
  deepfake: DeepfakeSignal | null;
  tampering: TamperingSignal | null;
  /** Fully AI-generated face detector; absent/null on older ai-engine builds. */
  synthetic?: SyntheticSignal | null;
  latency_ms: number;
  warnings: string[];
}

export interface ExplanationPayload {
  explanation_id: string;
  result_id: string;
  method: string;
  target_layer: string;
  overlay_path: string;
  heatmap_path: string | null;
}

export interface ForgeryAnalysis {
  forgery_result: ForgeryResultPayload;
  explanation: ExplanationPayload | null;
  /** Whole-image ELA map PNG on the ai-engine's disk; absent on older builds. */
  ela_path?: string | null;
}

export type ForgeryAnalysisOutcome =
  | { ok: true; analysis: ForgeryAnalysis }
  /** retryable: the engine may answer later (offline, busy, crashed). */
  | { ok: false; retryable: boolean; reason: string };

/**
 * Send an uploaded image to the AI engine for deepfake + tampering analysis.
 * Never throws: the orchestrator (6.9) decides whether to try again.
 */
export async function analyzeForgery(
  fileBuffer: Buffer,
  filename: string,
  mimeType: string,
  caseId?: string,
  signal?: AbortSignal,
  /**
   * Untouched original upload bytes, pre-dating core-api's own JPEG
   * re-encode. Used only for the ELA evidence map, which needs the image's
   * real compression history (see falsora_ai/engine_66/tampering/ela.py) —
   * without it, the engine falls back to `fileBuffer` (the re-encoded copy),
   * which produces a near-black ELA map for most images.
   */
  originalBuffer?: Buffer | null
): Promise<ForgeryAnalysisOutcome> {
  try {
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(fileBuffer)], { type: mimeType || "image/png" }),
      filename
    );
    if (originalBuffer) {
      form.append(
        "original_file",
        new Blob([new Uint8Array(originalBuffer)]),
        `original-${filename}`
      );
    }
    if (caseId) form.append("case_id", caseId);
    form.append("explain", "true");

    // Model inference is slower than the decision-engine's rule lookups.
    const timeout = AbortSignal.timeout(30000);
    const res = await fetch(`${AI_ENGINE_URL}/ai/forgery/analyze`, {
      method: "POST",
      body: form,
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
    const body = await res.text();
    if (!res.ok) {
      console.warn(`[ai-engine] /ai/forgery/analyze returned ${res.status}`);
      // No model files on that machine: waiting a few seconds won't change it
      const noModel = body.includes("model_unavailable");
      return {
        ok: false,
        retryable: res.status >= 500 && !noModel,
        reason: noModel ? "AI models are not installed" : `AI engine returned HTTP ${res.status}`,
      };
    }
    const analysis = JSON.parse(body) as ForgeryAnalysis;
    if (!analysis?.forgery_result) {
      return { ok: false, retryable: true, reason: "AI engine sent an unreadable reply" };
    }
    return { ok: true, analysis };
  } catch (err) {
    console.warn("[ai-engine] /ai/forgery/analyze failed:", err instanceof Error ? err.message : err);
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    return {
      ok: false,
      retryable: true,
      reason: timedOut ? "AI engine did not answer in time" : "AI engine could not be reached",
    };
  }
}
