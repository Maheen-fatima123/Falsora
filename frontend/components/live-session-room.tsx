"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Camera, Copy, Link2, Loader2, Radio, Square } from "lucide-react";
import {
  fetchWsTicket,
  liveWsUrl,
  riskClass,
  riskLabel,
  type LiveScoreMessage,
} from "@/lib/liveWs";
import { fetchApi } from "@/lib/api";
import { stopMediaStream } from "@/lib/mediaStream";
import { cn } from "@/lib/utils";
import { readNetwork, type NetworkTotals } from "@/lib/stream-quality";
import { useStreamQuality } from "@/hooks/use-stream-quality";
import { startVideoLoopback } from "@/lib/webrtc-stats";

type Props = {
  sessionId: string;
  title?: string;
  inviteUrl?: string | null;
  mode: "publish" | "observe";
  inviteToken?: string;
  canEnd?: boolean;
  onEnded?: () => void;
  /** Fired whenever this room fully releases the camera (end, leave, unload). */
  onCameraStopped?: () => void;
  deferStart?: boolean;
  /** Stream opened by parent (invite Join). Room takes ownership and will stop it. */
  initialStream?: MediaStream | null;
  /** Host only. Saves a camera check about every 2 seconds. */
  recordQuality?: boolean;
};

function trackLive(stream: MediaStream | null | undefined): boolean {
  return Boolean(stream?.getVideoTracks().some((t) => t.readyState === "live"));
}

/** Cancel pending hard-stop when React Strict Mode remounts immediately. */
const pendingStopTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function LiveSessionRoom({
  sessionId,
  title,
  inviteUrl,
  mode,
  inviteToken,
  canEnd,
  onEnded,
  onCameraStopped,
  deferStart = false,
  initialStream = null,
  recordQuality = false,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const frameIndexRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const stopPeerRef = useRef<(() => void) | null>(null);
  const networkRef = useRef<NetworkTotals | null>(null);
  /** Once true, never re-attach camera (blocks layout-effect resurrect). */
  const cameraKilledRef = useRef(false);
  const onCameraStoppedRef = useRef(onCameraStopped);
  const initialStreamRef = useRef(initialStream);
  onCameraStoppedRef.current = onCameraStopped;
  initialStreamRef.current = initialStream;

  const hasInitialStream = initialStream != null;
  const shouldDefer = Boolean(deferStart && mode === "publish" && !hasInitialStream);

  const [status, setStatus] = useState<"idle" | "connecting" | "ready" | "error" | "ended">(
    shouldDefer ? "idle" : "connecting"
  );
  const [error, setError] = useState<string | null>(null);
  const [modelWarning, setModelWarning] = useState<string | null>(null);
  const [score, setScore] = useState<LiveScoreMessage | null>(null);
  const [alertFlash, setAlertFlash] = useState(false);
  const [copied, setCopied] = useState(false);
  const [ending, setEnding] = useState(false);
  const [starting, setStarting] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewCount, setPreviewCount] = useState(0);
  const [network, setNetwork] = useState<{
    bitrateKbps: number | null;
    packetLossPct: number | null;
  }>({ bitrateKbps: null, packetLossPct: null });
  const [qualityPeer, setQualityPeer] = useState<RTCPeerConnection | null>(null);
  const qualityOkRef = useRef(true);

  useStreamQuality({
    sessionId,
    videoRef,
    active: recordQuality && cameraOn,
    peerConnection: qualityPeer,
    onSample: (result) => {
      qualityOkRef.current = result.qualityOk;
    },
  });

  function clearTimer() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  /** Hard-release camera — always stop tracks (including invite initialStream). */
  function stopPeer() {
    stopPeerRef.current?.();
    stopPeerRef.current = null;
    peerRef.current = null;
    networkRef.current = null;
    setQualityPeer(null);
    qualityOkRef.current = true;
    setNetwork({ bitrateKbps: null, packetLossPct: null });
  }

  function killCamera() {
    clearTimer();
    stopPeer();
    cameraKilledRef.current = true;

    const active = streamRef.current;
    stopMediaStream(active);
    const initial = initialStreamRef.current;
    if (initial && initial !== active) {
      stopMediaStream(initial);
    }

    streamRef.current = null;
    if (videoRef.current) {
      try {
        videoRef.current.pause();
      } catch {
        /* ignore */
      }
      videoRef.current.srcObject = null;
    }
    setCameraOn(false);
    onCameraStoppedRef.current?.();
  }

  function softDetachVideo() {
    clearTimer();
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  function bindVideo(stream: MediaStream) {
    if (cameraKilledRef.current) return false;
    const video = videoRef.current;
    if (!video) return false;
    if (video.srcObject !== stream) {
      video.srcObject = stream;
    }
    video.muted = true;
    video.playsInline = true;
    void video.play().catch(() => {});
    return true;
  }

  function startCaptureLoop() {
    clearTimer();
    timerRef.current = setInterval(() => {
      if (cameraKilledRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const ws = wsRef.current;
      if (!video || !canvas || !ws || ws.readyState !== WebSocket.OPEN) return;
      if (video.videoWidth < 16 || video.videoHeight < 16) return;

      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(video, 0, 0);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.7);
      const idx = frameIndexRef.current++;
      ws.send(
        JSON.stringify({
          type: "frame",
          frameIndex: idx,
          data: dataUrl,
          qualityOk: qualityOkRef.current,
        })
      );
    }, 1000);
  }

  async function useStream(stream: MediaStream) {
    if (cameraKilledRef.current) {
      stopMediaStream(stream);
      return;
    }
    if (streamRef.current && streamRef.current !== stream) {
      stopMediaStream(streamRef.current);
    }
    streamRef.current = stream;
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    bindVideo(stream);
    startCaptureLoop();
    setCameraOn(trackLive(stream));
    try {
      const loop = await startVideoLoopback(stream);
      if (cameraKilledRef.current || streamRef.current !== stream) {
        loop.stop();
        return;
      }
      stopPeerRef.current = loop.stop;
      peerRef.current = loop.sender;
      setQualityPeer(loop.sender);
    } catch {
      setError((prev) => prev || "Camera is on, but WebRTC stats could not start.");
    }
  }

  async function openCameraOwned() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("unsupported");
    }
    cameraKilledRef.current = false;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: false,
    });
    await useStream(stream);
  }

  function handleSessionEnded() {
    const pending = pendingStopTimers.get(sessionId);
    if (pending) {
      clearTimeout(pending);
      pendingStopTimers.delete(sessionId);
    }
    setStatus("ended");
    killCamera();
    setPreviewUrl(null);
    wsRef.current?.close();
    wsRef.current = null;
    onEnded?.();
  }

  function handleWsMessage(ev: MessageEvent) {
    try {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === "ready") {
        setStatus("ready");
      } else if (msg.type === "preview" && typeof msg.data === "string") {
        setPreviewUrl(msg.data);
        setPreviewCount((n) => n + 1);
      } else if (msg.type === "score") {
        setScore(msg as LiveScoreMessage);
      } else if (msg.type === "alert") {
        setAlertFlash(true);
        setTimeout(() => setAlertFlash(false), 4000);
      } else if (msg.type === "ended") {
        handleSessionEnded();
      } else if (msg.type === "error") {
        if (msg.code === "model_unavailable") {
          setModelWarning(
            "Live AI model not loaded (missing ONNX). Camera/preview still works; scores need models/efficientnet_b0_int8.onnx."
          );
        } else {
          setError(msg.message || "Live session error");
        }
      }
    } catch {
      /* ignore */
    }
  }

  async function connectWs() {
    let url: string;
    if (inviteToken) {
      url = liveWsUrl({ sessionId, invite: inviteToken });
    } else {
      const ticket = await fetchWsTicket();
      if (!ticket) {
        throw new Error("Could not get WebSocket ticket. Log out and log in again.");
      }
      url = liveWsUrl({
        sessionId,
        token: ticket,
        mode: mode === "observe" ? "observe" : "publish",
      });
    }

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      wsRef.current = ws;
      const timeout = setTimeout(() => {
        reject(new Error("WebSocket connection timed out"));
        ws.close();
      }, 10000);

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === "ready") {
            clearTimeout(timeout);
            setStatus("ready");
            resolve();
          }
        } catch {
          /* ignore */
        }
        handleWsMessage(ev);
      };

      ws.onerror = () => {
        clearTimeout(timeout);
        reject(new Error("WebSocket failed — is core-api running on port 4000?"));
      };
    });
  }

  const handleStartCamera = async () => {
    setStarting(true);
    setError(null);
    try {
      await openCameraOwned();
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        await connectWs();
      }
      setStatus("ready");
    } catch {
      setCameraOn(false);
    } finally {
      setStarting(false);
    }
  };

  useLayoutEffect(() => {
    if (mode !== "publish") return;
    if (cameraKilledRef.current || status === "ended") return;
    const stream = streamRef.current || initialStream;
    if (stream && trackLive(stream)) {
      streamRef.current = stream;
      bindVideo(stream);
      setCameraOn(true);
      if (!timerRef.current) startCaptureLoop();
    }
  });

  useEffect(() => {
    if (shouldDefer) return;

    let cancelled = false;
    // Cancel a deferred stop from Strict Mode's previous mount.
    const pending = pendingStopTimers.get(sessionId);
    if (pending) {
      clearTimeout(pending);
      pendingStopTimers.delete(sessionId);
    }
    cameraKilledRef.current = false;

    async function boot() {
      setStatus("connecting");
      setError(null);

      try {
        if (mode === "publish") {
          if (initialStream && trackLive(initialStream)) {
            await useStream(initialStream);
          } else if (initialStream && !trackLive(initialStream)) {
            if (!cancelled) setCameraOn(false);
          } else {
            await openCameraOwned();
          }
        }
      } catch {
        if (!cancelled) setCameraOn(false);
      }

      try {
        await connectWs();
        if (!cancelled) setStatus("ready");
      } catch (err) {
        if (!cancelled) {
          const wsMsg = err instanceof Error ? err.message : "WebSocket failed";
          setError((prev) => [prev, wsMsg].filter(Boolean).join(" "));
          setStatus(streamRef.current ? "ready" : "error");
        }
      }
    }

    void boot();

    return () => {
      cancelled = true;
      softDetachVideo();
      wsRef.current?.close();
      wsRef.current = null;
      // Defer hard stop so Strict Mode remount can cancel it; real navigations still release.
      const prev = pendingStopTimers.get(sessionId);
      if (prev) clearTimeout(prev);
      pendingStopTimers.set(
        sessionId,
        setTimeout(() => {
          pendingStopTimers.delete(sessionId);
          killCamera();
        }, 250)
      );
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, shouldDefer, mode, hasInitialStream]);

  useEffect(() => {
    if (!cameraOn) return;
    let stopped = false;
    const tick = async () => {
      const pc = peerRef.current;
      if (!pc || stopped) return;
      try {
        const reading = await readNetwork(pc, networkRef.current);
        if (stopped) return;
        networkRef.current = reading.totals;
        setNetwork({
          bitrateKbps: reading.bitrateKbps,
          packetLossPct: reading.packetLossPct,
        });
      } catch {
        networkRef.current = null;
      }
    };
    const timer = setInterval(() => void tick(), 2000);
    void tick();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [cameraOn]);

  useEffect(() => {
    const hardStop = () => {
      const pending = pendingStopTimers.get(sessionId);
      if (pending) {
        clearTimeout(pending);
        pendingStopTimers.delete(sessionId);
      }
      killCamera();
      wsRef.current?.close();
      wsRef.current = null;
    };
    window.addEventListener("pagehide", hardStop);
    window.addEventListener("beforeunload", hardStop);
    return () => {
      window.removeEventListener("pagehide", hardStop);
      window.removeEventListener("beforeunload", hardStop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const handleCopy = async () => {
    if (!inviteUrl) return;
    await navigator.clipboard.writeText(inviteUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleEnd = async () => {
    setEnding(true);
    try {
      await fetchApi(`http://localhost:4000/api/streams/${sessionId}/end`, {
        method: "POST",
      });
      handleSessionEnded();
    } catch {
      killCamera();
      setError("Failed to end session");
    } finally {
      setEnding(false);
    }
  };

  if (status === "idle") {
    return (
      <Card className="border-border/60 max-w-lg mx-auto">
        <CardContent className="p-8 flex flex-col items-center text-center gap-4">
          <Camera className="h-10 w-10 text-primary" />
          <h2 className="text-lg font-semibold">{title || "Live verification"}</h2>
          <Button
            size="lg"
            className="cursor-pointer gap-2 w-full"
            onClick={handleStartCamera}
            disabled={starting}
          >
            {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
            {starting ? "Waiting for Allow…" : "Allow camera"}
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{title || "Live verification"}</h2>
          <p className="text-xs text-muted-foreground font-mono">{sessionId}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={riskClass(score?.riskState)}>
            <Radio className="h-3 w-3 mr-1" />
            {riskLabel(score?.riskState)}
          </Badge>
          {canEnd && status !== "ended" && (
            <Button
              variant="destructive"
              size="sm"
              onClick={handleEnd}
              disabled={ending}
              className="cursor-pointer"
            >
              {ending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Square className="h-4 w-4" />}
              <span className="ml-1">End session</span>
            </Button>
          )}
        </div>
      </div>

      {inviteUrl && mode === "observe" && (
        <Card className="border-border/50 bg-muted/30">
          <CardContent className="p-3 flex flex-wrap items-center gap-2 text-sm">
            <Link2 className="h-4 w-4 text-muted-foreground shrink-0" />
            <span className="text-muted-foreground text-xs">Share invite — guest opens camera:</span>
            <code className="text-[11px] truncate max-w-[280px] flex-1">{inviteUrl}</code>
            <Button size="sm" variant="outline" onClick={handleCopy} className="cursor-pointer">
              <Copy className="h-3.5 w-3.5 mr-1" />
              {copied ? "Copied" : "Copy"}
            </Button>
          </CardContent>
        </Card>
      )}

      {alertFlash && (
        <div className="rounded-md border border-red-500/40 bg-red-500/15 px-3 py-2 text-sm text-red-300 font-medium">
          HIGH-RISK alert — reviewer notified.
        </div>
      )}

      {modelWarning && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {modelWarning}
        </div>
      )}

      {error && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="overflow-hidden border-border/50">
          <div className="relative aspect-video bg-zinc-950 flex items-center justify-center">
            {mode === "publish" ? (
              <>
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  autoPlay
                  className="absolute inset-0 h-full w-full object-cover"
                  style={{ transform: "scaleX(-1)" }}
                />
                {!cameraOn && status !== "ended" && (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/70 p-4">
                    <Button
                      size="lg"
                      className="cursor-pointer gap-2"
                      onClick={handleStartCamera}
                      disabled={starting}
                    >
                      {starting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Camera className="h-4 w-4" />
                      )}
                      {starting ? "Waiting for Allow…" : "Allow camera"}
                    </Button>
                  </div>
                )}
              </>
            ) : (
              <>
                {previewUrl && status !== "ended" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previewUrl}
                    alt="Guest live feed"
                    className="absolute inset-0 h-full w-full object-cover"
                    style={{ transform: "scaleX(-1)" }}
                  />
                ) : (
                  <div className="z-10 flex flex-col items-center gap-2 text-muted-foreground p-6 text-center">
                    <Camera className="h-10 w-10 opacity-40" />
                    <p className="text-sm">
                      {status === "ended"
                        ? "Session ended"
                        : "Waiting for guest camera… Open the invite link and join."}
                    </p>
                    {status === "connecting" && (
                      <Loader2 className="h-5 w-5 animate-spin mt-2" />
                    )}
                  </div>
                )}
              </>
            )}
            {status === "connecting" && !cameraOn && mode === "publish" && (
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/40">
                <Loader2 className="h-8 w-8 animate-spin text-white" />
              </div>
            )}
            {status === "ended" && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 text-white text-sm">
                Session ended — camera released
              </div>
            )}
          </div>
          <canvas ref={canvasRef} className="hidden" />
        </Card>

        <Card className="border-border/50">
          <CardContent className="p-4 flex flex-col gap-3">
            <h3 className="text-sm font-semibold">Live trust readout</h3>
            {/* One primary number: the smoothed rolling average, since that's what
                drives the risk state/alert below. The raw latest-frame score is
                noisy frame-to-frame, so it's shown only as small supporting text
                here instead of as its own same-sized tile (previously "Rolling
                authenticity" vs "Frame authenticity" looked like two competing
                scores with no explanation — this was confusing). */}
            <div className="rounded-md bg-muted/40 p-3">
              <p className="text-[10px] uppercase text-muted-foreground">
                Authenticity (smoothed average)
              </p>
              <p className="text-3xl font-mono font-semibold">
                {score ? `${(score.rollingAuthenticity * 100).toFixed(0)}%` : "—"}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Latest single frame: {score ? `${(score.authenticity * 100).toFixed(0)}%` : "—"}{" "}
                (noisy — the smoothed average above is what decides risk state)
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-md bg-muted/40 p-3">
                <p className="text-[10px] uppercase text-muted-foreground">Face detected</p>
                <p className="font-medium">
                  {score ? (score.faceDetected ? "Yes" : "No") : "—"}
                </p>
              </div>
              <div className="rounded-md bg-muted/40 p-3">
                <p className="text-[10px] uppercase text-muted-foreground">Frames received</p>
                <p className="font-mono">{score?.framesProcessedTotal ?? previewCount}</p>
              </div>
              {/* Fully-AI-generated-face branch — same unvalidated checkpoint as the
                  static upload path's "Fully AI-Generated Face" meter. Shown with the
                  same "Not Sure" mid-range band rather than a confident Low/High label
                  this model can't back up (see cases/[id]/page.tsx's DetectionMeter). */}
              <div className="rounded-md bg-muted/40 p-3 col-span-2">
                <p className="text-[10px] uppercase text-muted-foreground">
                  Fully AI-generated face (rolling)
                </p>
                {(() => {
                  const v = score?.rollingSynthetic;
                  if (typeof v !== "number") {
                    return <p className="text-sm font-medium text-muted-foreground">Not available</p>;
                  }
                  const pct = Math.round(v * 1000) / 10;
                  const inconclusive = v >= 0.35 && v <= 0.65;
                  const color = inconclusive
                    ? "text-sky-500"
                    : pct >= 70
                    ? "text-red-500"
                    : pct >= 40
                    ? "text-amber-500"
                    : "text-emerald-500";
                  const label = inconclusive
                    ? "Not Sure"
                    : pct >= 70
                    ? "High"
                    : pct >= 40
                    ? "Medium"
                    : "Low";
                  return (
                    <p className={cn("text-2xl font-mono font-semibold", color)}>
                      {pct}% <span className="text-xs font-sans font-normal">({label})</span>
                    </p>
                  );
                })()}
                <p className="mt-1 text-[10px] text-muted-foreground">
                  A separate, early-stage check. It does not affect the risk badge above.
                </p>
              </div>
              {mode === "publish" && (
                <>
                  <div className="rounded-md bg-muted/40 p-3">
                    <p className="text-[10px] uppercase text-muted-foreground">Bitrate</p>
                    <p className="font-mono font-semibold">
                      {network.bitrateKbps == null ? "—" : `${network.bitrateKbps.toFixed(0)} kbps`}
                    </p>
                  </div>
                  <div className="rounded-md bg-muted/40 p-3">
                    <p className="text-[10px] uppercase text-muted-foreground">Packet loss</p>
                    <p className="font-mono font-semibold">
                      {network.packetLossPct == null ? "—" : `${network.packetLossPct.toFixed(1)}%`}
                    </p>
                  </div>
                </>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              The risk badge above turns HIGH-RISK only when "Authenticity" (the big number
              at the top) drops below 35%. Nothing else on this screen changes that badge.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
