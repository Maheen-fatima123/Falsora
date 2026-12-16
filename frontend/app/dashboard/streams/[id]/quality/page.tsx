"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertTriangle, ArrowLeft, Camera, Loader2, Square } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useStreamQuality } from "@/hooks/use-stream-quality";
import { fetchApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  STREAMS_API,
  type QualityLevel,
  type QualityReport,
  type QualityResult,
} from "@/lib/stream-quality";
import { startVideoLoopback } from "@/lib/webrtc-stats";

const CHART_POINTS = 60;

type Point = { time: string; score: number };

const LEVEL_STYLE: Record<QualityLevel, string> = {
  GOOD: "bg-emerald-500/15 text-emerald-500",
  FAIR: "bg-amber-500/15 text-amber-500",
  POOR: "bg-destructive/15 text-destructive",
};

const ISSUE_TITLE: Record<string, string> = {
  LOW_FPS: "Slow picture",
  LOW_RESOLUTION: "Small picture",
  HIGH_LATENCY: "Slow connection",
  LOW_BITRATE: "Thin video",
  PACKET_LOSS: "Lost packets",
  TOO_DARK: "Too dark",
  TOO_BRIGHT: "Too bright",
  LOW_CONTRAST: "Flat picture",
  BLURRY: "Blurry",
};

function clock(iso: string | Date): string {
  return new Date(iso).toLocaleTimeString();
}

function show(value: number | null | undefined, unit = "", digits = 0): string {
  return value == null ? "—" : `${value.toFixed(digits)}${unit}`;
}

function cameraError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError") return "Camera access was blocked. Allow it in the browser and try again.";
  if (name === "NotFoundError") return "No camera was found on this device.";
  if (name === "NotReadableError") return "The camera is being used by another app.";
  return "The camera could not be started.";
}

export default function StreamMonitorPage() {
  const { id } = useParams<{ id: string }>();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const stopLoopback = useRef<(() => void) | null>(null);
  const [peer, setPeer] = useState<RTCPeerConnection | null>(null);

  const [report, setReport] = useState<QualityReport | null>(null);
  const [loadError, setLoadError] = useState("");
  const [cameraOn, setCameraOn] = useState(false);
  const [starting, setStarting] = useState(false);
  const [ending, setEnding] = useState(false);
  const [cameraMsg, setCameraMsg] = useState("");
  const [latest, setLatest] = useState<QualityResult | null>(null);
  const [points, setPoints] = useState<Point[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await fetchApi(`${STREAMS_API}/${id}/quality?limit=${CHART_POINTS}`);
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.message);
      const data = body.data as QualityReport;
      setReport(data);
      setPoints(data.samples.map((s) => ({ time: clock(s.timestamp), score: s.score })));
      setLoadError("");
    } catch (e) {
      setLoadError((e instanceof Error && e.message) || "Failed to load the session.");
    }
  }, [id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- set after the fetch resolves
    void load();
  }, [load]);

  const stopCamera = useCallback(() => {
    stopLoopback.current?.();
    stopLoopback.current = null;
    setPeer(null);
    streamRef.current?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOn(false);
    setLatest(null);
  }, []);

  // Leaving the page must switch the camera off, even mid-permission-prompt
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopLoopback.current?.();
      stopLoopback.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  const startCamera = async () => {
    setStarting(true);
    setCameraMsg("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      const video = videoRef.current;
      if (!mounted.current || !video) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      stream.getVideoTracks()[0].onended = () => {
        stopCamera();
        setCameraMsg("The camera was disconnected.");
      };
      video.srcObject = stream;
      await video.play();
      setCameraOn(true);
      try {
        const loop = await startVideoLoopback(stream);
        if (!mounted.current) {
          loop.stop();
          return;
        }
        stopLoopback.current = loop.stop;
        setPeer(loop.sender);
      } catch {
        if (mounted.current) {
          setCameraMsg("Camera is on, but WebRTC stats could not start.");
        }
      }
    } catch (e) {
      stopCamera();
      setCameraMsg(cameraError(e));
    } finally {
      setStarting(false);
    }
  };

  const onSessionEnded = useCallback(() => {
    stopCamera();
    void load();
  }, [stopCamera, load]);

  const monitor = useStreamQuality({
    sessionId: id,
    videoRef,
    active: cameraOn,
    peerConnection: peer,
    onSample: (result) => {
      setLatest(result);
      setPoints((prev) =>
        [...prev, { time: clock(new Date()), score: result.score }].slice(-CHART_POINTS)
      );
    },
    onEnded: onSessionEnded,
  });

  const endSession = async () => {
    setEnding(true);
    try {
      const res = await fetchApi(`${STREAMS_API}/${id}/end`, { method: "POST" });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.message);
      onSessionEnded();
    } catch (e) {
      toast.error((e instanceof Error && e.message) || "Failed to end the session.");
    } finally {
      setEnding(false);
    }
  };

  if (!report) {
    return loadError ? (
      <p className="text-sm text-destructive">{loadError}</p>
    ) : (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading session…
      </div>
    );
  }

  const { session, summary } = report;
  const live = session.status === "ACTIVE";
  const flagged = new Map(latest?.issues.map((i) => [i.code, i.severity]));
  const saved = report.samples.at(-1);
  const m = latest?.metrics ?? (saved
    ? {
        fps: saved.fps,
        width: saved.width,
        height: saved.height,
        latencyMs: saved.latencyMs,
        bitrateKbps: saved.bitrate,
        packetLossPct: saved.packetLoss,
        brightness: saved.brightness,
        contrast: saved.contrast,
        sharpness: saved.sharpness,
      }
    : undefined);

  const tiles: { label: string; value: string; codes: string[]; note?: string }[] = [
    { label: "Frame rate", value: show(m?.fps, " fps"), codes: ["LOW_FPS"] },
    {
      label: "Resolution",
      value: m?.width && m?.height ? `${m.width}×${m.height}` : "—",
      codes: ["LOW_RESOLUTION"],
    },
    { label: "Latency", value: show(m?.latencyMs, " ms"), codes: ["HIGH_LATENCY"] },
    { label: "Brightness", value: show(m?.brightness), codes: ["TOO_DARK", "TOO_BRIGHT"] },
    { label: "Contrast", value: show(m?.contrast), codes: ["LOW_CONTRAST"] },
    { label: "Sharpness", value: show(m?.sharpness), codes: ["BLURRY"] },
    {
      label: "Bitrate",
      value: show(m?.bitrateKbps, " kbps"),
      codes: ["LOW_BITRATE"],
      note: cameraOn && !peer ? "Connecting…" : undefined,
    },
    {
      label: "Packet loss",
      value: show(m?.packetLossPct, "%", 1),
      codes: ["PACKET_LOSS"],
      note: cameraOn && !peer ? "Connecting…" : undefined,
    },
  ];

  const problemCounts = new Map<string, number>();
  for (const sample of report.samples) {
    for (const code of sample.issues) {
      problemCounts.set(code, (problemCounts.get(code) ?? 0) + 1);
    }
  }
  const problems = [...problemCounts.entries()].sort((a, b) => b[1] - a[1]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-4">
        <Link
          href="/dashboard/streams"
          className="inline-flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> All sessions
        </Link>
        {session.caseId && (
          <Link
            href={`/dashboard/cases/${session.caseId}`}
            className="text-xs font-medium text-primary hover:underline"
          >
            Session case
          </Link>
        )}
      </div>
      <PageHeader
        title={session.title}
        description={`${live ? "Live" : "Ended"} · ${new Date(session.startedAt).toLocaleString()}`}
      >
        {live && session.isHost && (
          <>
            {cameraOn ? (
              <Button variant="outline" size="sm" onClick={stopCamera}>
                Stop camera
              </Button>
            ) : (
              <Button size="sm" disabled={starting} onClick={() => void startCamera()}>
                {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                Start camera
              </Button>
            )}
            <Button variant="destructive" size="sm" disabled={ending} onClick={() => void endSession()}>
              <Square className="h-3.5 w-3.5" /> End session
            </Button>
          </>
        )}
      </PageHeader>

      {latest?.degraded && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Picture or connection is poor. The face score is less reliable until it recovers.
        </div>
      )}

      {live && session.isHost && (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="overflow-hidden p-0 lg:col-span-3">
            <div className="relative flex aspect-video items-center justify-center bg-black">
              <video
                ref={videoRef}
                muted
                playsInline
                className={cn("h-full w-full object-contain", !cameraOn && "invisible")}
              />
              {!cameraOn && (
                <p className="absolute px-6 text-center text-sm text-white/70">
                  {cameraMsg || "Start the camera to measure this session."}
                </p>
              )}
            </div>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                Latest check
                {latest && (
                  <Badge className={LEVEL_STYLE[latest.level]}>
                    {latest.level} · {latest.score}/100
                  </Badge>
                )}
              </CardTitle>
              <CardDescription>
                {monitor.paused ? "Paused" : latest ? "Updated every 2 seconds" : cameraOn ? "Measuring…" : "Camera off"}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {monitor.error && <p className="text-sm text-destructive">{monitor.error}</p>}
              <dl className="grid grid-cols-2 gap-3">
                {tiles.map((t) => {
                  const severity = t.codes.map((c) => flagged.get(c)).find(Boolean);
                  return (
                    <div
                      key={t.label}
                      className={cn(
                        "rounded-lg border border-border/50 p-3",
                        severity === "poor" && "border-destructive/50 bg-destructive/10",
                        severity === "fair" && "border-amber-500/50 bg-amber-500/10"
                      )}
                    >
                      <dt className="text-xs text-muted-foreground">{t.label}</dt>
                      <dd className="font-mono text-sm font-semibold">{t.value}</dd>
                      {t.note && t.value === "—" && (
                        <dd className="text-[10px] text-muted-foreground">{t.note}</dd>
                      )}
                    </div>
                  );
                })}
              </dl>
              {latest && latest.issues.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {latest.issues.map((i) => (
                    <Badge
                      key={i.code}
                      className={i.severity === "poor" ? LEVEL_STYLE.POOR : LEVEL_STYLE.FAIR}
                    >
                      {ISSUE_TITLE[i.code] ?? i.message}
                    </Badge>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {live && !session.isHost && (
        <p className="text-sm text-muted-foreground">Only the host can start the camera.</p>
      )}

      {!live && summary.samples > 0 && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <CardTitle>Session</CardTitle>
            {saved && (
              <Badge className={LEVEL_STYLE[saved.level]}>
                {saved.level} · {Math.round(saved.score)}
              </Badge>
            )}
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["Checks", String(summary.samples)],
                ["Average", show(summary.averageScore)],
                ["Lowest", show(summary.lowestScore)],
                ["Poor", show(summary.poorPercent, "%")],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="font-mono text-lg font-semibold">{value}</dd>
                </div>
              ))}
            </dl>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {tiles.map((t) => (
                <div key={t.label}>
                  <dt className="text-xs text-muted-foreground">{t.label}</dt>
                  <dd className="font-mono text-sm font-semibold">{t.value}</dd>
                </div>
              ))}
            </dl>
            {problems.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {problems.map(([code, count]) => (
                  <Badge key={code} variant="outline">
                    {ISSUE_TITLE[code] ?? code} · {count}
                  </Badge>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Score</CardTitle>
        </CardHeader>
        <CardContent>
          {points.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {live
                ? "No checks yet. They save from the live camera, about every 2 seconds."
                : "No camera checks were saved for this session."}
            </p>
          ) : (
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={points} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="time" stroke="#888888" fontSize={11} minTickGap={40} />
                  <YAxis domain={[0, 100]} stroke="#888888" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#0f172a",
                      borderColor: "#1e293b",
                      borderRadius: "8px",
                      fontSize: "12px",
                      color: "#f8fafc",
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="score"
                    name="Score"
                    stroke="#14b8a6"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      {!live && summary.samples > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Session summary</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {[
                ["Samples", String(summary.samples)],
                ["Average score", show(summary.averageScore)],
                ["Lowest score", show(summary.lowestScore)],
                ["Poor quality", show(summary.poorPercent, "%")],
                ["Average frame rate", show(summary.averageFps, " fps")],
                ["Average latency", show(summary.averageLatencyMs, " ms")],
                ["Average bitrate", show(summary.averageBitrateKbps, " kbps")],
                ["Average packet loss", show(summary.averagePacketLossPct, "%", 1)],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="font-mono text-lg font-semibold">{value}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      )}

      {!live && summary.samples === 0 && (
        <Card>
          <CardContent className="flex flex-col gap-2 pt-6 text-sm text-muted-foreground">
            <p>
              This page tracks camera quality (brightness, sharpness, bitrate…), which is only
              measured while this quality page's own camera is running. None was captured for
              this session.
            </p>
            <p>
              For the authenticity/detection results, see{" "}
              <Link href={`/dashboard/streams/${id}`} className="font-medium text-primary hover:underline">
                the session record
              </Link>
              .
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
