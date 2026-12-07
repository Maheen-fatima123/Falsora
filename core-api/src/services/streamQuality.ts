/**
 * Module 6.15 — Stream Quality Monitoring.
 *
 * assessQuality() judges one sample. StreamQualityMonitor smooths the samples
 * of one session, so a single bad frame doesn't raise an alert. Neither touches
 * the database.
 */

export type QualityLevel = "GOOD" | "FAIR" | "POOR";

/** One measurement of a live session. null means "not available". */
export interface QualityMetrics {
  fps: number | null;
  width: number | null;
  height: number | null;
  latencyMs: number | null;
  bitrateKbps: number | null;
  packetLossPct: number | null;
  brightness: number | null;
  contrast: number | null;
  sharpness: number | null;
}

export interface QualityIssue {
  code: string;
  severity: "fair" | "poor";
  message: string;
}

export interface QualityAssessment {
  score: number;
  level: QualityLevel;
  /** Forward to ai-engine /ai/frame/score: 6.16 down-weights frames when false. */
  qualityOk: boolean;
  issues: QualityIssue[];
}

interface Rule {
  code: string;
  value: (m: QualityMetrics) => number | null;
  /** Values below these are fair / poor. */
  below?: { fair: number; poor: number };
  /** Values above these are fair / poor. */
  above?: { fair: number; poor: number };
  message: string;
}

/**
 * Starting thresholds: the image limits were chosen on synthetic frames and the
 * network limits from common video-call guidance. Tune them on real sessions.
 */
export const QUALITY_RULES: Rule[] = [
  {
    code: "LOW_FPS",
    value: (m) => m.fps,
    below: { fair: 15, poor: 8 },
    message: "Low frame rate",
  },
  {
    code: "LOW_RESOLUTION",
    value: (m) => (m.width === null || m.height === null ? null : Math.min(m.width, m.height)),
    below: { fair: 480, poor: 240 },
    message: "Low resolution",
  },
  {
    code: "HIGH_LATENCY",
    value: (m) => m.latencyMs,
    above: { fair: 250, poor: 600 },
    message: "Slow connection",
  },
  {
    code: "LOW_BITRATE",
    value: (m) => m.bitrateKbps,
    below: { fair: 400, poor: 150 },
    message: "Low bitrate",
  },
  {
    code: "PACKET_LOSS",
    value: (m) => m.packetLossPct,
    above: { fair: 2, poor: 8 },
    message: "Packet loss",
  },
  {
    code: "TOO_DARK",
    value: (m) => m.brightness,
    below: { fair: 70, poor: 40 },
    message: "Too dark",
  },
  {
    code: "TOO_BRIGHT",
    value: (m) => m.brightness,
    above: { fair: 200, poor: 225 },
    message: "Too bright",
  },
  {
    code: "LOW_CONTRAST",
    value: (m) => m.contrast,
    below: { fair: 25, poor: 12 },
    message: "Flat image, camera may be covered",
  },
  {
    code: "BLURRY",
    value: (m) => m.sharpness,
    below: { fair: 60, poor: 20 },
    message: "Blurry image",
  },
];

const PENALTY = { fair: 10, poor: 45 } as const;

export function assessQuality(metrics: QualityMetrics): QualityAssessment {
  const issues: QualityIssue[] = [];
  for (const rule of QUALITY_RULES) {
    const v = rule.value(metrics);
    if (v === null) continue;
    const poor =
      (rule.below && v < rule.below.poor) || (rule.above && v > rule.above.poor);
    const fair =
      (rule.below && v < rule.below.fair) || (rule.above && v > rule.above.fair);
    if (poor || fair) {
      issues.push({
        code: rule.code,
        severity: poor ? "poor" : "fair",
        message: rule.message,
      });
    }
  }

  const level: QualityLevel = issues.some((i) => i.severity === "poor")
    ? "POOR"
    : issues.length > 0
      ? "FAIR"
      : "GOOD";
  const score = Math.max(
    0,
    issues.reduce((left, i) => left - PENALTY[i.severity], 100)
  );
  return { score, level, qualityOk: level !== "POOR", issues };
}

/** Samples in a row needed to enter or leave the degraded state. */
export const STREAK_TO_CHANGE = 3;
/** After this long without a sample, the last verdict says nothing about now. */
export const STALE_MS = 10_000;

export class StreamQualityMonitor {
  private degraded = false;
  private streak = 0;
  private last: { qualityOk: boolean; at: number } | null = null;

  /** Returns the smoothed state, and whether this sample just made it degrade. */
  push(assessment: QualityAssessment, now = Date.now()): { degraded: boolean; justDegraded: boolean } {
    // Samples either side of a gap are not "in a row"
    if (this.last && now - this.last.at > STALE_MS) this.streak = 0;
    this.last = { qualityOk: assessment.qualityOk, at: now };

    const isPoor = !assessment.qualityOk;
    this.streak = isPoor === this.degraded ? 0 : this.streak + 1;
    if (this.streak < STREAK_TO_CHANGE) {
      return { degraded: this.degraded, justDegraded: false };
    }
    this.degraded = isPoor;
    this.streak = 0;
    return { degraded: this.degraded, justDegraded: this.degraded };
  }

  /** Latest verdict. True when there is no recent sample (the 6.16 default). */
  qualityOk(now = Date.now()): boolean {
    return !this.last || now - this.last.at > STALE_MS || this.last.qualityOk;
  }

  msSinceLast(now = Date.now()): number {
    return this.last ? now - this.last.at : Infinity;
  }
}

const monitors = new Map<string, StreamQualityMonitor>();

export function monitorFor(sessionId: string): StreamQualityMonitor {
  let monitor = monitors.get(sessionId);
  if (!monitor) {
    monitor = new StreamQualityMonitor();
    monitors.set(sessionId, monitor);
  }
  return monitor;
}

/** Call when a session ends or is deleted. */
export function dropMonitor(sessionId: string): void {
  monitors.delete(sessionId);
}

/**
 * For the live frame handler (6.14): pass the result as `quality_ok` to
 * ai-engine /ai/frame/score, which carries it to the 6.16 rolling score.
 */
export function isStreamQualityOk(sessionId: string): boolean {
  return monitors.get(sessionId)?.qualityOk() ?? true;
}
