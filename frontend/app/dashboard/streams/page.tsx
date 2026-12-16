"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Activity, Plus, Trash2, Eye, Radio } from "lucide-react";
import { AddStreamModal } from "@/components/add-stream-modal";
import { fetchApi } from "@/lib/api";
import { hasPermission, readStoredUser } from "@/lib/rbac";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type StreamRow = {
  id: string;
  status: string;
  startedAt: string;
  hostId: string;
  inviteUrl?: string | null;
  caseRef?: { id?: string; title?: string; status?: string; assignedTo?: string | null };
};

export default function StreamsPage() {
  const router = useRouter();
  const [streams, setStreams] = useState<StreamRow[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [user, setUser] = useState(readStoredUser());
  const canStart = hasPermission(user, "streams:start");
  const [deleteConfirmStream, setDeleteConfirmStream] = useState<StreamRow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const load = useCallback(() => {
    fetchApi("http://localhost:4000/api/streams")
      .then((res) => res.json())
      .then((data) => {
        if (data.success && Array.isArray(data.data)) {
          setStreams(data.data);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setUser(readStoredUser());
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  const handleStreamCreated = (newStream: StreamRow & { mode?: string }) => {
    setStreams((prev) => [newStream, ...prev]);
    const observe = newStream.mode === "invite";
    router.push(
      `/dashboard/streams/${newStream.id}${observe ? "?mode=observe" : ""}`
    );
  };

  const handleEndSession = (id: string) => {
    fetchApi(`http://localhost:4000/api/streams/${id}/end`, { method: "POST" })
      .then((res) => res.json())
      .then((data) => {
        if (data.success) load();
      })
      .catch(() => {});
  };

  const handleRemoveStream = (id: string) => {
    // End first (notifies WS clients to drop camera), then remove row.
    setIsDeleting(true);
    fetchApi(`http://localhost:4000/api/streams/${id}/end`, { method: "POST" })
      .catch(() => {})
      .finally(() => {
        setStreams((prev) => prev.filter((s) => s.id !== id));
        fetchApi(`http://localhost:4000/api/streams/${id}`, { method: "DELETE" })
          .catch(() => {})
          .finally(() => {
            setIsDeleting(false);
            setDeleteConfirmStream(null);
          });
      });
  };

  const role = user?.role || "User";
  const activeCount = streams.filter((s) => s.status === "ACTIVE" || s.status === "FLAGGED").length;
  const subtitle =
    role === "Reviewer"
      ? "Monitor live sessions and HIGH-RISK alerts (observe only). You cannot start sessions — a User or Admin must."
      : role === "Administrator"
        ? "Start, oversee, or end any live verification session."
        : "Start a self webcam check or invite someone to verify live.";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-muted-foreground max-w-xl">{subtitle}</p>
        {canStart && (
          <Button onClick={() => setIsModalOpen(true)} className="cursor-pointer gap-2">
            <Plus className="h-4 w-4" />
            New live session
          </Button>
        )}
      </div>

      <AddStreamModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onStreamCreated={handleStreamCreated}
      />

      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        {streams.map((stream) => (
          <Card
            key={stream.id}
            className="overflow-hidden bg-background/60 backdrop-blur border-border/50 group pt-0 flex flex-col justify-between"
          >
            <div>
              <div className="relative aspect-video bg-muted flex items-center justify-center border-b border-border/50 overflow-hidden">
                <Radio className="h-10 w-10 text-muted-foreground/40" />
                <div className="absolute top-3 left-3 z-20 flex gap-2">
                  <Badge
                    variant="secondary"
                    className={`backdrop-blur-md border-none text-white ${
                      stream.status === "ENDED"
                        ? "bg-zinc-500/80"
                        : stream.status === "FLAGGED"
                          ? "bg-red-500/80"
                          : "bg-red-500/80"
                    }`}
                  >
                    <Activity
                      className={`h-3 w-3 mr-1 ${stream.status === "ACTIVE" ? "animate-pulse" : ""}`}
                    />
                    {stream.status}
                  </Badge>
                </div>
                <div className="absolute inset-0 z-10 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/40">
                  <Link
                    href={`/dashboard/streams/${stream.id}${
                      role === "Reviewer" || !canStart ? "?mode=observe" : ""
                    }`}
                    className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-sm text-primary-foreground hover:bg-primary/80"
                  >
                    <Eye className="h-4 w-4" />
                    Open
                  </Link>
                </div>
              </div>
              <CardContent className="p-4">
                <div className="flex justify-between items-start gap-4">
                  <div className="overflow-hidden">
                    <h3 className="font-semibold text-sm leading-tight truncate">
                      {stream.caseRef?.title || "Webcam Session"}
                    </h3>
                    <p className="text-[11px] text-muted-foreground font-mono mt-0.5 truncate">
                      Started: {new Date(stream.startedAt).toLocaleString()}
                    </p>
                    <div className="mt-2 flex flex-col gap-1">
                      {stream.caseRef?.id && (
                        <Link
                          href={`/dashboard/cases/${stream.caseRef.id}`}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          Open session case
                        </Link>
                      )}
                      <Link
                        href={
                          stream.status === "ACTIVE"
                            ? `/dashboard/streams/${stream.id}`
                            : `/dashboard/streams/${stream.id}/quality`
                        }
                        className="text-xs font-medium text-primary hover:underline"
                      >
                        {stream.status === "ACTIVE" ? "Open live monitor" : "Open camera quality report"}
                      </Link>
                      <p className="text-[11px] leading-snug text-muted-foreground">
                        Session case is the face result. Camera quality is the webcam.
                      </p>
                    </div>
                  </div>
                  {canStart && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setDeleteConfirmStream(stream)}
                      className="h-8 w-8 shrink-0 text-muted-foreground hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                      title="Delete Session Record"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                {stream.status === "ACTIVE" && canStart && stream.hostId === user?.id && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-3 w-full cursor-pointer"
                    onClick={() => handleEndSession(stream.id)}
                  >
                    End session
                  </Button>
                )}
              </CardContent>
            </div>
          </Card>
        ))}

        {canStart && (
          <Card
            onClick={() => setIsModalOpen(true)}
            className="overflow-hidden bg-background/30 border-dashed border-border/50 hover:border-primary/50 hover:bg-accent/30 transition-all cursor-pointer flex flex-col items-center justify-center min-h-[240px] p-6 text-center group"
          >
            <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mb-3 group-hover:scale-110 group-hover:bg-primary/10 group-hover:text-primary transition-all">
              <Plus className="h-6 w-6 text-muted-foreground group-hover:text-primary transition-colors" />
            </div>
            <h3 className="font-semibold text-muted-foreground group-hover:text-foreground transition-colors">
              Start Webcam Session
            </h3>
            <p className="text-xs text-muted-foreground mt-1">
              Self-check or invite someone via link
            </p>
          </Card>
        )}

        {!canStart && streams.length === 0 && (
          <Card className="col-span-full border-dashed p-10 text-center text-sm text-muted-foreground space-y-2">
            <p>No sessions to monitor yet.</p>
            <p className="text-xs">
              Log in as <strong>User</strong> or <strong>Admin</strong> → Live Check / Live Streams →{" "}
              <strong>New live session</strong> (invite link). While status is ACTIVE, it shows here
              for you to Open (observe only). Guest camera in Incognito can still look “on” after the
              host ends the session — that does not create a new Monitor row.
            </p>
          </Card>
        )}

        {!canStart && streams.length > 0 && activeCount === 0 && (
          <p className="col-span-full text-xs text-amber-200/90">
            No ACTIVE live feed right now — rows below are recent / ended. Start a new session as
            User/Admin to watch a live guest camera.
          </p>
        )}
      </div>

      <AlertDialog
        open={!!deleteConfirmStream}
        onOpenChange={(open) => !open && setDeleteConfirmStream(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia className="bg-destructive/10 text-destructive">
              <Trash2 className="w-6 h-6" />
            </AlertDialogMedia>
            <AlertDialogTitle>Delete session record?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete{" "}
              <span className="font-semibold text-foreground">
                {deleteConfirmStream?.caseRef?.title || "this webcam session"}
              </span>
              ?
              <br />
              <br />
              This ends the session (if active) and permanently removes its record. This
              action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setDeleteConfirmStream(null)}>
              Cancel
            </AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => deleteConfirmStream && handleRemoveStream(deleteConfirmStream.id)}
              disabled={isDeleting}
            >
              {isDeleting ? "Deleting..." : "Delete Record"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
