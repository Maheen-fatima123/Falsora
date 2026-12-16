/** Shared types and browser-side measurement for module 6.15. */

export const STREAMS_API = "http://localhost:4000/api/streams";

export type QualityLevel = "GOOD" | "FAIR" | "POOR";

export type QualitySample = {
  id: string;
  timestamp: string;
  fps: number | null;
  width: number | null;
  height: number | null;
  latencyMs: number | null;
  bitrate: number | null;
  packetLoss: number | null;
  brightness: number | null;
  contrast: number | null;
  sharpness: number | null;
  score: number;
  level: QualityLevel;
  issues: string[];
};

/** Server verdict on the sample just sent. */
export type QualityResult = {
  score: number;
  level: QualityLevel;
  qualityOk: boolean;
  /** Smoothed over several samples; drives the warning banner. */
  degraded: boolean;
  issues: { code: string; severity: "fair" | "poor"; message: string }[];
  metrics: {
    fps: number | null;
    width: number | null;
    height: number | null;
    latencyMs: number | null;
    bitrateKbps: number | null;
    packetLossPct: number | null;
    brightness: number | null;
    contrast: number | null;
    sharpness: number | null;
  };
  serverMs: number;
};

export type QualityReport = {
  session: {
    id: string;
    caseId: string;
    title: string;
    status: string;
    startedAt: string;
    endedAt: string | null;
    isHost: boolean;
  };
  summary: {
    samples: number;
    averageScore: number | null;
    lowestScore: number | null;
    poorPercent: number | null;
    averageFps: number | null;
    averageLatencyMs: number | null;
    averageBitrateKbps: number | null;
    averagePacketLossPct: number | null;
  };
  samples: QualitySample[];
};

const FRAME_WIDTH = 320;

/** Small JPEG of the current video frame as base64, or null if none is ready. */
export function captureFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement): string | null {
  if (!video.videoWidth || !video.videoHeight) return null;
  canvas.width = FRAME_WIDTH;
  canvas.height = Math.round((FRAME_WIDTH * video.videoHeight) / video.videoWidth);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8).split(",")[1] ?? null;
}

/** Counts displayed frames. rate() gives the fps since the previous call. */
export class FrameCounter {
  private frames = 0;
  private since = performance.now();
  private handle = 0;

  constructor(private video: HTMLVideoElement) {
    this.schedule();
  }

  private supported() {
    return "requestVideoFrameCallback" in this.video;
  }

  private schedule() {
    if (!this.supported()) return;
    this.handle = this.video.requestVideoFrameCallback(() => {
      this.frames++;
      this.schedule();
    });
  }

  rate(): number | null {
    const seconds = (performance.now() - this.since) / 1000;
    const fps = this.supported() && seconds >= 1 ? this.frames / seconds : null;
    this.reset();
    return fps;
  }

  reset() {
    this.frames = 0;
    this.since = performance.now();
  }

  stop() {
    if (this.supported()) this.video.cancelVideoFrameCallback(this.handle);
  }
}

export type NetworkTotals = { at: number; bytes: number; packets: number; lost: number };

/**
 * Outgoing video bitrate and packet loss since the previous reading. Needs the
 * RTCPeerConnection from module 6.14.
 */
export async function readNetwork(
  pc: Pick<RTCPeerConnection, "getStats">,
  previous: NetworkTotals | null
): Promise<{ totals: NetworkTotals; bitrateKbps: number | null; packetLossPct: number | null }> {
  const totals: NetworkTotals = { at: performance.now(), bytes: 0, packets: 0, lost: 0 };
  (await pc.getStats()).forEach((report) => {
    const s = report as RTCStats & {
      kind?: string;
      mediaType?: string;
      bytesSent?: number;
      packetsSent?: number;
      packetsLost?: number;
    };
    const kind = s.kind ?? s.mediaType;
    if (kind !== "video") return;
    if (s.type === "outbound-rtp") {
      totals.bytes += s.bytesSent ?? 0;
      totals.packets += s.packetsSent ?? 0;
    } else if (s.type === "remote-inbound-rtp") {
      totals.lost += s.packetsLost ?? 0;
    }
  });

  // No earlier reading, or the counters restarted with a new connection
  if (!previous || totals.bytes < previous.bytes || totals.packets < previous.packets) {
    return { totals, bitrateKbps: null, packetLossPct: null };
  }
  const ms = totals.at - previous.at;
  const sent = totals.packets - previous.packets;
  const lost = Math.max(0, totals.lost - previous.lost);
  return {
    totals,
    bitrateKbps: ms > 0 ? ((totals.bytes - previous.bytes) * 8) / ms : null,
    packetLossPct: sent > 0 ? Math.min(100, (lost / sent) * 100) : null,
  };
}
