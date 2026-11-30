"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { fetchApi } from "@/lib/api";
import {
  captureFrame,
  FrameCounter,
  readNetwork,
  STREAMS_API,
  type NetworkTotals,
  type QualityResult,
} from "@/lib/stream-quality";

const SAMPLE_MS = 2_000;

type Options = {
  sessionId: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  /** True while the camera is running. */
  active: boolean;
  /** Module 6.14's connection; bitrate and packet loss stay empty without it. */
  peerConnection?: RTCPeerConnection | null;
  onSample?: (result: QualityResult) => void;
  /** The server says the session has ended. */
  onEnded?: () => void;
};

/** Measures the live video every two seconds and sends it to the server (6.15). */
export function useStreamQuality(options: Options) {
  const { sessionId, videoRef, active, peerConnection = null } = options;
  const [error, setError] = useState("");
  const [paused, setPaused] = useState(false);

  // Latest callbacks, without restarting the sampling loop when they change
  const callbacks = useRef(options);
  useEffect(() => {
    callbacks.current = options;
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!active || !video) return;

    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let latencyMs: number | null = null;
    let network: NetworkTotals | null = null;
    const canvas = document.createElement("canvas");
    const counter = new FrameCounter(video);

    const sample = async () => {
      // Browsers stop rendering hidden tabs, which would look like 0 fps
      if (document.visibilityState !== "visible") {
        setPaused(true);
        return;
      }
      setPaused(false);

      const frame = captureFrame(video, canvas);
      const fps = counter.rate();
      let bitrateKbps: number | null = null;
      let packetLossPct: number | null = null;
      if (peerConnection) {
        try {
          const reading = await readNetwork(peerConnection, network);
          network = reading.totals;
          ({ bitrateKbps, packetLossPct } = reading);
        } catch {
          network = null;
        }
      }
      if (!frame && fps === null) return;

      const sentAt = performance.now();
      try {
        const res = await fetchApi(`${STREAMS_API}/${sessionId}/quality`, {
          method: "POST",
          body: JSON.stringify({
            fps,
            width: video.videoWidth || null,
            height: video.videoHeight || null,
            latencyMs,
            bitrateKbps,
            packetLossPct,
            frame,
          }),
        });
        const roundTrip = performance.now() - sentAt;
        const body = await res.json();
        if (stopped) return;
        if (res.status === 409) {
          stopped = true;
          callbacks.current.onEnded?.();
          return;
        }
        if (!res.ok || !body.success) throw new Error(body.message);
        const result = body.data as QualityResult;
        // Network time only; reported with the next sample
        latencyMs = Math.min(60_000, Math.max(0, roundTrip - result.serverMs));
        setError("");
        callbacks.current.onSample?.(result);
      } catch (e) {
        if (stopped) return;
        latencyMs = null;
        setError((e instanceof Error && e.message) || "Can't reach the quality service.");
      }
    };

    const loop = async () => {
      await sample();
      if (!stopped) timer = setTimeout(() => void loop(), SAMPLE_MS);
    };
    timer = setTimeout(() => void loop(), SAMPLE_MS);

    const onVisible = () => {
      if (document.visibilityState === "visible") counter.reset();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      stopped = true;
      clearTimeout(timer);
      counter.stop();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [sessionId, videoRef, active, peerConnection]);

  return { error, paused };
}
