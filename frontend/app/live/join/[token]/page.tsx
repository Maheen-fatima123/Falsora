"use client";

import React, { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { Camera, Fingerprint, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LiveSessionRoom } from "@/components/live-session-room";
import { stopMediaStream } from "@/lib/mediaStream";

const API =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/api$/, "") || "http://localhost:4000";

/** Call only from a click — opens the browser’s native Allow camera dialog. */
async function openCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("unsupported");
  }
  return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
}

export default function GuestJoinPage() {
  const params = useParams();
  const token = params.token as string;
  const streamRef = useRef<MediaStream | null>(null);

  const [loading, setLoading] = useState(true);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [needRetry, setNeedRetry] = useState(false);
  const [joined, setJoined] = useState(false);
  const [sessionOver, setSessionOver] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [meta, setMeta] = useState<{
    sessionId: string;
    title: string;
    inviteToken: string;
  } | null>(null);

  const releaseLocalCamera = () => {
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    setCameraStream(null);
  };

  useEffect(() => {
    fetch(`${API}/api/streams/join/${encodeURIComponent(token)}`)
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok || !data.success) {
          throw new Error(data.error || "Invalid or expired invite");
        }
        setMeta({
          sessionId: data.data.sessionId,
          title: data.data.title,
          inviteToken: data.data.inviteToken,
        });
      })
      .catch((e) => setLookupError(e instanceof Error ? e.message : "Join failed"))
      .finally(() => setLoading(false));
  }, [token]);

  // Always free camera if guest closes/leaves this tab.
  useEffect(() => {
    const stop = () => releaseLocalCamera();
    window.addEventListener("pagehide", stop);
    window.addEventListener("beforeunload", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("beforeunload", stop);
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleJoin = async () => {
    setJoining(true);
    setNeedRetry(false);
    try {
      releaseLocalCamera();
      const stream = await openCamera();
      streamRef.current = stream;
      setCameraStream(stream);
      setJoined(true);
      setSessionOver(false);
    } catch {
      setNeedRetry(true);
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border/50 px-4 py-3 flex items-center gap-2">
        <Fingerprint className="h-5 w-5 text-primary" />
        <span className="font-bold tracking-wider">FALSORA</span>
        <span className="text-xs text-muted-foreground ml-2">Live verification invite</span>
      </header>

      <main className="mx-auto max-w-5xl p-4 md:p-8">
        {loading && (
          <div className="flex items-center justify-center py-24 gap-2 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" /> Looking up invite…
          </div>
        )}

        {lookupError && (
          <div className="mb-4 rounded-md border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
            {lookupError}
          </div>
        )}

        {meta && !joined && !sessionOver && (
          <Card className="mx-auto max-w-lg border-border/60">
            <CardContent className="p-8 flex flex-col items-center text-center gap-5">
              <div className="h-14 w-14 rounded-full bg-primary/10 flex items-center justify-center">
                <ShieldCheck className="h-7 w-7 text-primary" />
              </div>
              <div>
                <h1 className="text-xl font-semibold">{meta.title}</h1>
                <p className="text-sm text-muted-foreground mt-2">
                  Tap below. Your browser will ask to use the camera — choose Allow.
                </p>
              </div>
              <Button
                size="lg"
                className="cursor-pointer gap-2 w-full max-w-sm"
                onClick={handleJoin}
                disabled={joining}
              >
                {joining ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
                {joining ? "Waiting for Allow…" : needRetry ? "Allow camera" : "Join session"}
              </Button>
            </CardContent>
          </Card>
        )}

        {meta && sessionOver && (
          <Card className="mx-auto max-w-lg border-border/60">
            <CardContent className="p-8 text-center space-y-2">
              <h1 className="text-xl font-semibold">Session ended</h1>
              <p className="text-sm text-muted-foreground">Camera has been turned off.</p>
            </CardContent>
          </Card>
        )}

        {meta && joined && cameraStream && !sessionOver && (
          <LiveSessionRoom
            sessionId={meta.sessionId}
            title={meta.title}
            mode="publish"
            inviteToken={meta.inviteToken}
            canEnd={false}
            initialStream={cameraStream}
            onCameraStopped={() => {
              streamRef.current = null;
              setCameraStream(null);
            }}
            onEnded={() => {
              releaseLocalCamera();
              setJoined(false);
              setSessionOver(true);
            }}
          />
        )}
      </main>
    </div>
  );
}
