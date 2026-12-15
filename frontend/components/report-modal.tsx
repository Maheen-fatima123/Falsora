"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Download, FileCheck2, FileText, Loader2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchApi } from "@/lib/api";

const API = "http://localhost:4000/api";

type SavedReport = {
  id: string;
  reportNumber: string | null;
  version: number;
  sha256: string | null;
  generatedAt: string;
};

type Verification = {
  authentic: boolean;
  sha256: string;
  reportNumber?: string | null;
  version?: number;
  generatedAt?: string;
  case?: { id: string; title: string };
};

export type ReportCase = {
  id: string;
  subject: string;
  status: string;
  trustScore: number | null;
  riskLevel: string | null;
  verdict: string | null;
};

/** Human-readable labels for the raw FinalVerdict enum (core-api/src/utils/verdicts.ts). */
const VERDICT_LABELS: Record<string, string> = {
  GENUINE: "Genuine",
  MANIPULATED: "Manipulated",
  SUSPICIOUS: "Suspicious — Review Recommended",
  INCONCLUSIVE: "Inconclusive",
};

const CONTENTS = [
  "Verdict, risk level and trust score",
  "Original file's SHA-256",
  "AI scores and decision reasons",
  "Source metadata",
  "Image, Grad-CAM and ELA evidence",
  "Reviewer decisions and comments",
  "Full audit trail with hash check",
  "Live session quality, if any",
];

function message(e: unknown, fallback: string): string {
  return (e instanceof Error && e.message) || fallback;
}

export function ForensicReportModal({
  isOpen,
  onClose,
  caseData,
}: {
  isOpen: boolean;
  onClose: () => void;
  caseData: ReportCase;
}) {
  const reportsUrl = `${API}/cases/${caseData.id}/reports`;
  const [reports, setReports] = useState<SavedReport[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [generating, setGenerating] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verification, setVerification] = useState<Verification | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetchApi(reportsUrl);
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.message);
      setReports(body.data);
      setLoadError("");
    } catch (e) {
      setLoadError(message(e, "Failed to load saved reports."));
    }
  }, [reportsUrl]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- set after the fetch resolves
    if (isOpen) void load();
  }, [isOpen, load]);

  const download = async (report: SavedReport) => {
    setDownloadingId(report.id);
    try {
      const res = await fetchApi(`${reportsUrl}/${report.id}/pdf`);
      if (!res.ok) throw new Error((await res.json()).message);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `Falsora_${report.reportNumber ?? report.id}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(message(e, "Download failed."));
    } finally {
      setDownloadingId(null);
    }
  };

  const generate = async () => {
    setGenerating(true);
    try {
      const res = await fetchApi(reportsUrl, { method: "POST" });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.message);
      toast.success(`Report ${body.data.reportNumber} created`);
      await load();
      await download(body.data);
    } catch (e) {
      toast.error(message(e, "The report could not be generated."));
    } finally {
      setGenerating(false);
    }
  };

  const verify = async (file: File) => {
    setVerifying(true);
    setVerification(null);
    try {
      const form = new FormData();
      form.append("pdf", file);
      // Plain fetch: the browser must set the multipart header itself
      const res = await fetch(`${API}/reports/verify`, {
        method: "POST",
        credentials: "include",
        body: form,
      });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.message);
      setVerification(body.data);
    } catch (e) {
      toast.error(message(e, "Verification failed."));
    } finally {
      setVerifying(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const analysing = caseData.status === "Analyzing";

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (open) return;
        setVerification(null);
        onClose();
      }}
    >
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto p-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <FileText className="h-5 w-5 text-primary" /> Digital Forensic Report
          </DialogTitle>
          <DialogDescription>
            {caseData.subject}
            <span className="block font-mono text-[11px]">{caseData.id}</span>
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-2 text-xs">
          <Badge variant="outline">Status: {caseData.status}</Badge>
          <Badge variant="outline">
            Verdict: {caseData.verdict ? (VERDICT_LABELS[caseData.verdict] ?? caseData.verdict) : "none yet"}
          </Badge>
          <Badge variant="outline">Risk: {caseData.riskLevel ?? "pending"}</Badge>
          <Badge variant="outline">
            Trust: {caseData.trustScore == null ? "N/A" : `${Math.round(caseData.trustScore * 100)}%`}
          </Badge>
        </div>

        <section className="rounded-lg border border-border/50 p-4">
          <h4 className="mb-2 text-sm font-semibold">New report</h4>
          <ul className="mb-4 grid list-disc gap-x-6 gap-y-1 pl-4 text-xs text-muted-foreground sm:grid-cols-2">
            {CONTENTS.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <Button size="sm" disabled={generating || analysing} onClick={() => void generate()}>
            {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
            {generating ? "Generating…" : "Generate and download"}
          </Button>
          {analysing && (
            <p className="mt-2 text-xs text-muted-foreground">
              Available when the analysis finishes.
            </p>
          )}
        </section>

        <section>
          <h4 className="mb-2 text-sm font-semibold">Saved reports</h4>
          {loadError ? (
            <p className="text-xs text-destructive">{loadError}</p>
          ) : reports === null ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : reports.length === 0 ? (
            <p className="text-xs text-muted-foreground">No reports for this case yet.</p>
          ) : (
            <ul className="divide-y divide-border/50">
              {reports.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-4 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {r.reportNumber
                        ? `${r.reportNumber} · version ${r.version}`
                        : "Older report, made before file checks"}
                    </p>
                    <p className="text-muted-foreground">{new Date(r.generatedAt).toLocaleString()}</p>
                    {r.sha256 && (
                      <p className="truncate font-mono text-[10px] text-muted-foreground" title={r.sha256}>
                        SHA-256 {r.sha256}
                      </p>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={downloadingId !== null}
                    onClick={() => void download(r)}
                  >
                    {downloadingId === r.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    Download
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="border-t border-border/50 pt-4">
          <h4 className="text-sm font-semibold">Verify a report</h4>
          <p className="mb-2 text-xs text-muted-foreground">
            Check that a PDF was issued by Falsora and has not been changed.
          </p>
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            aria-label="Report PDF to verify"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void verify(file);
            }}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={verifying}
            onClick={() => fileInput.current?.click()}
          >
            {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileCheck2 className="h-3.5 w-3.5" />}
            Choose PDF
          </Button>
          {verification && (
            <div role="status" className="mt-3 flex items-start gap-2 text-xs">
              {verification.authentic ? (
                <>
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                  <p>
                    Unchanged Falsora report {verification.reportNumber}, version {verification.version},
                    issued {new Date(verification.generatedAt!).toLocaleString()}
                    {verification.case ? ` for “${verification.case.title}”` : ""}.
                  </p>
                </>
              ) : (
                <>
                  <XCircle className="h-4 w-4 shrink-0 text-destructive" />
                  <p>No match. This file was changed, or was not issued by this system.</p>
                </>
              )}
            </div>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}
