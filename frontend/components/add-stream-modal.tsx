"use client";

import React, { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Camera, Loader2, Link2, User, Video } from "lucide-react";
import { fetchApi } from "@/lib/api";

interface AddStreamModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStreamCreated: (newStream: any) => void;
}

export function AddStreamModal({ isOpen, onClose, onStreamCreated }: AddStreamModalProps) {
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<"self" | "invite">("self");
  const [record, setRecord] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setIsSubmitting(true);

    try {
      const res = await fetchApi("http://localhost:4000/api/streams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, mode, record }),
      });

      const data = await res.json();
      if (data.success) {
        onStreamCreated({ ...data.data, mode });
        resetAndClose();
      } else {
        setErrorMsg(data.message || data.error || "Failed to start webcam session.");
      }
    } catch {
      setErrorMsg("Failed to start session. Backend might be offline.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetAndClose = () => {
    setTitle("");
    setMode("self");
    setRecord(false);
    setErrorMsg("");
    onClose();
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) resetAndClose();
      }}
    >
      <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-hidden p-0 bg-background border-border/60 shadow-2xl flex flex-col">
        <div className="p-6 pb-2 overflow-y-auto flex flex-col gap-5">
          <DialogHeader className="border-b border-border/40 pb-3">
            <DialogTitle className="text-xl font-bold font-heading flex items-center gap-2">
              <Camera className="h-5 w-5 text-primary" /> Start live session
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground mt-0.5">
              Creates a verification case and opens a live scoring room.
            </DialogDescription>
          </DialogHeader>

          {errorMsg && (
            <div className="p-3 text-xs text-red-500 bg-red-500/10 border border-red-500/20 rounded-md">
              {errorMsg}
            </div>
          )}

          <form id="add-stream-form" onSubmit={handleSubmit} className="flex flex-col gap-5">
            <div className="space-y-1.5">
              <Label htmlFor="session-title" className="text-xs font-medium">
                Session title (optional)
              </Label>
              <Input
                id="session-title"
                placeholder="e.g. Identity Verification - John Doe"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="bg-background/50 text-sm"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-medium">Who is on camera?</Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMode("self")}
                  className={`rounded-md border p-3 text-left text-xs cursor-pointer transition-colors ${
                    mode === "self"
                      ? "border-primary bg-primary/10"
                      : "border-border/60 hover:bg-muted/40"
                  }`}
                >
                  <User className="h-4 w-4 mb-1" />
                  <div className="font-semibold">My webcam</div>
                  <div className="text-muted-foreground mt-0.5">Self authenticity check</div>
                </button>
                <button
                  type="button"
                  onClick={() => setMode("invite")}
                  className={`rounded-md border p-3 text-left text-xs cursor-pointer transition-colors ${
                    mode === "invite"
                      ? "border-primary bg-primary/10"
                      : "border-border/60 hover:bg-muted/40"
                  }`}
                >
                  <Link2 className="h-4 w-4 mb-1" />
                  <div className="font-semibold">Invite someone</div>
                  <div className="text-muted-foreground mt-0.5">
                    Share a link — they open camera
                  </div>
                </button>
              </div>
            </div>

            <label
              htmlFor="record-session"
              className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border/60 p-3 text-xs hover:bg-muted/40"
            >
              <input
                id="record-session"
                type="checkbox"
                checked={record}
                onChange={(e) => setRecord(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 cursor-pointer accent-primary"
              />
              <span>
                <span className="flex items-center gap-1.5 font-semibold">
                  <Video className="h-3.5 w-3.5" /> Record this session
                </span>
                <span className="mt-0.5 block text-muted-foreground">
                  Saves the captured frames as evidence on the case, viewable
                  later like other case media. If left off, only the
                  numeric authenticity scores are kept — no images or video.
                </span>
              </span>
            </label>
          </form>
        </div>

        <DialogFooter className="m-0 px-6 py-4 rounded-b-xl border-t bg-muted/50 flex flex-row justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={resetAndClose}
            disabled={isSubmitting}
            className="cursor-pointer"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="add-stream-form"
            disabled={isSubmitting}
            className="gap-2 cursor-pointer"
          >
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Camera className="h-4 w-4" />
            )}
            {isSubmitting ? "Starting..." : "Start session"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
