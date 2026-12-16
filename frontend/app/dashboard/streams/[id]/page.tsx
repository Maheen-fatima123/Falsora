"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Loader2 } from "lucide-react";
import { LiveSessionRoom } from "@/components/live-session-room";
import { fetchApi } from "@/lib/api";
import { readStoredUser } from "@/lib/rbac";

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
    inviteUrl?: string | null;
    caseRef?: { id?: string; title?: string };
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

  // Camera (publish) for host self-check or admin testing — never for reviewer /
  // invite-host watch mode (?mode=observe).
  let roomMode: "publish" | "observe" = "observe";
  if (forceObserve || isReviewer) {
    roomMode = "observe";
  } else if (isHost || isAdmin) {
    roomMode = "publish";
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
