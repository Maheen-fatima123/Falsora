"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Loader2, FileBarChart, ImageOff } from "lucide-react";
import { LiveSessionRoom } from "@/components/live-session-room";
import { fetchApi } from "@/lib/api";
import { readStoredUser } from "@/lib/rbac";

const API = process.env.NEXT_PUBLIC_API_URL?.replace(/\/api$/, "") || "http://localhost:4000";

type RollingScoreRow = {
  avgScore: number;
  avgSynthetic: number | null;
  windowEnd: number;
  flagged: boolean;
};

type RecordedFrame = {
  id: string;
  frameTs: number;
  imagePath: string;
  forgeryScore: number | null;
};

export default function StreamDetailPage() {
  const params = useParams();
  const search = useSearchParams();
  const router = useRouter();
  const id = params.id as string;
  /** Invite-host watches guest camera — set when creating with mode=invite */
  const forceObserve = search.get("mode") === "observe";

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    id: string;
    status: string;
    hostId: string;
    startedAt?: string;
    endedAt?: string | null;
    recordEnabled?: boolean;
    inviteUrl?: string | null;
    caseRef?: { id?: string; title?: string };
    rollingScores?: RollingScoreRow[];
    frames?: RecordedFrame[];
  } | null>(null);

  const user = readStoredUser();

  useEffect(() => {
    fetchApi(`http://localhost:4000/api/streams/${id}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.success) setSession(data.data);
        else setError(data.error || "Session not found");
      })
      .catch(() => setError("Failed to load session"))
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground gap-2">
        <Loader2 className="h-5 w-5 animate-spin" /> Loading session…
      </div>
    );
  }

  if (error || !session) {
    return (
      <div className="flex flex-col gap-3 py-10">
        <p className="text-sm text-red-400">{error || "Not found"}</p>
        <Link
          href="/dashboard/streams"
          className="inline-flex w-fit items-center rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted"
        >
          <ArrowLeft className="h-4 w-4 mr-1" /> Back
        </Link>
      </div>
    );
  }

  const isHost = Boolean(user?.id && session.hostId === user.id);
  const isReviewer = user?.role === "Reviewer";
  const isAdmin = user?.role === "Administrator";
  const isActive = session.status === "ACTIVE";

  // Camera (publish) for host self-check or admin testing — never for reviewer /
  // invite-host watch mode (?mode=observe), and never once the session has
  // ended: opening a past session must not re-request the camera or start a
  // new capture (see historical view below).
  let roomMode: "publish" | "observe" = "observe";
  if (forceObserve || isReviewer) {
    roomMode = "observe";
  } else if (isHost || isAdmin) {
    roomMode = "publish";
  }

  if (!isActive) {
    const latest = session.rollingScores?.[0];
    const frames = session.frames ?? [];
    return (
      <div className="flex flex-col gap-4">
        <Link
          href="/dashboard/streams"
          className="inline-flex w-fit -ml-2 items-center rounded-lg px-2 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4 mr-1" /> All live sessions
        </Link>

        <div className="rounded-xl border border-border/60 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-lg font-semibold">
              {session.caseRef?.title || "Live session"}
            </h1>
            <span className="rounded-full border border-border/60 px-2.5 py-0.5 text-xs font-medium">
              {session.status}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            This session has ended — it's a read-only record, not a live camera.
          </p>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-border/50 p-3">
              <div className="text-xs text-muted-foreground">Final authenticity</div>
              <div className="font-mono text-sm font-semibold">
                {latest ? `${Math.round(latest.avgScore * 100)}%` : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-border/50 p-3">
              <div className="text-xs text-muted-foreground">Flagged high-risk</div>
              <div className="font-mono text-sm font-semibold">
                {latest ? (latest.flagged ? "Yes" : "No") : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-border/50 p-3">
              <div className="text-xs text-muted-foreground">Started</div>
              <div className="font-mono text-sm font-semibold">
                {session.startedAt ? new Date(session.startedAt).toLocaleString() : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-border/50 p-3">
              <div className="text-xs text-muted-foreground">Ended</div>
              <div className="font-mono text-sm font-semibold">
                {session.endedAt ? new Date(session.endedAt).toLocaleString() : "—"}
              </div>
            </div>
          </div>

          <Link
            href={`/dashboard/streams/${session.id}/quality`}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
          >
            <FileBarChart className="h-3.5 w-3.5" /> View quality report
          </Link>
        </div>

        <div className="rounded-xl border border-border/60 p-5">
          <h2 className="text-sm font-semibold">Recorded frames</h2>
          {!session.recordEnabled ? (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
              <ImageOff className="h-3.5 w-3.5" /> Recording was not enabled for this session —
              only the numeric scores above were kept.
            </p>
          ) : frames.length === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">
              No frames were saved (the session may have ended before any frame was scored).
            </p>
          ) : (
            <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
              {frames.map((f) => (
                <a
                  key={f.id}
                  href={`${API}${f.imagePath}`}
                  target="_blank"
                  rel="noreferrer"
                  className="block overflow-hidden rounded-md border border-border/50"
                >
                  <img
                    src={`${API}${f.imagePath}`}
                    alt={`Frame ${f.frameTs}`}
                    className="aspect-square w-full object-cover"
                  />
                </a>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/dashboard/streams"
        className="inline-flex w-fit -ml-2 items-center rounded-lg px-2 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4 mr-1" /> All live sessions
      </Link>
      {session.caseRef?.id && (
        <Link
          href={`/dashboard/cases/${session.caseRef.id}`}
          className="w-fit text-sm font-medium text-primary hover:underline"
        >
          Open session case
        </Link>
      )}

      {roomMode === "observe" && (
        <p className="text-xs text-muted-foreground">
          Observer mode — you watch scores from the guest/host camera. Open{" "}
          <strong>My webcam</strong> when creating a session if you want your own camera.
        </p>
      )}

      <LiveSessionRoom
        sessionId={session.id}
        title={session.caseRef?.title}
        inviteUrl={session.inviteUrl}
        mode={roomMode}
        canEnd={Boolean(isHost || isAdmin)}
        recordQuality={isHost}
        onEnded={() => router.push("/dashboard/streams")}
      />
    </div>
  );
}
