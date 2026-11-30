import crypto from "node:crypto";
import multer from "multer";
import { Router, type Response } from "express";
import type { AuthenticatedRequest } from "../middleware/auth";
import { prisma } from "../db";
import { collectReportData } from "../services/reportData";
import { renderReportPdf } from "../services/reportPdf";
import { appendAuditLog } from "../utils/audit";
import { canAccessCase } from "../utils/caseAccess";
import { deleteReportFile, readReportFile, writeReportFile } from "../utils/reportStorage";

/**
 * Module 6.10 — /api/cases/:id/reports, behind requireAuth. The PDF is built on
 * the server from stored data, so its contents can't be chosen by the caller.
 */
const router = Router({ mergeParams: true });

const CASE_ACCESS = { id: true, createdBy: true, assignedTo: true, status: true } as const;

const sha256 = (bytes: Buffer) => crypto.createHash("sha256").update(bytes).digest("hex");

type ReportRow = NonNullable<Awaited<ReturnType<typeof prisma.report.findFirst>>>;

function publicReport(r: ReportRow) {
  return {
    id: r.id,
    caseId: r.caseId,
    reportNumber: r.reportNumber,
    version: r.version,
    sha256: r.sha256,
    generatedBy: r.generatedBy,
    generatedAt: r.generatedAt,
  };
}

/** Sends the error response itself and returns null when access is refused. */
async function accessibleCase(req: AuthenticatedRequest, res: Response) {
  const found = await prisma.case.findUnique({
    where: { id: req.params.id as string },
    select: {
      ...CASE_ACCESS,
      jobs: { orderBy: { updatedAt: "desc" }, take: 1, select: { status: true } },
      streamSessions: { where: { status: "ACTIVE" }, select: { id: true } },
    },
  });
  if (!found) {
    res.status(404).json({ success: false, message: "Case not found." });
    return null;
  }
  if (!canAccessCase(req.user, found)) {
    res.status(403).json({ success: false, message: "You do not have access to this case." });
    return null;
  }
  return found;
}

/**
 * GET /api/cases/:id/reports
 */
router.get("/", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const found = await accessibleCase(req, res);
    if (!found) return;
    const reports = await prisma.report.findMany({
      where: { caseId: found.id },
      orderBy: { generatedAt: "desc" },
    });
    return res.json({ success: true, data: reports.map(publicReport) });
  } catch (error) {
    console.error("GET reports error:", error);
    return res.status(500).json({ success: false, message: "Failed to list reports." });
  }
});

/**
 * POST /api/cases/:id/reports — generate a new report version.
 */
router.post("/", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const found = await accessibleCase(req, res);
    if (!found) return;
    const userId = req.user!.userId;

    const job = found.jobs[0]?.status;
    if (found.status === "Analyzing" && (job === "PROCESSING" || job === "PENDING")) {
      return res
        .status(409)
        .json({ success: false, message: "The analysis is still running. Try again when it finishes." });
    }
    if (found.streamSessions.length > 0) {
      return res
        .status(409)
        .json({ success: false, message: "The live session is still running. End it first." });
    }

    const [data, user, previous] = await Promise.all([
      collectReportData(found.id),
      prisma.user.findUnique({
        where: { id: userId },
        select: { name: true, role: { select: { name: true } } },
      }),
      prisma.report.count({ where: { caseId: found.id } }),
    ]);
    if (!data || !user) {
      return res.status(404).json({ success: false, message: "Case not found." });
    }

    const id = crypto.randomUUID();
    const generatedAt = new Date();
    const version = previous + 1;
    const reportNumber = `FR-${generatedAt.toISOString().slice(0, 10).replace(/-/g, "")}-${id.slice(0, 8).toUpperCase()}`;
    const pdf = await renderReportPdf(data, {
      reportNumber,
      version,
      generatedAt,
      generatedBy: `${user.name}${user.role ? ` (${user.role.name})` : ""}`,
    });

    const fileName = `${reportNumber}.pdf`;
    const digest = sha256(pdf);
    writeReportFile(fileName, pdf);
    let report;
    try {
      report = await prisma.report.create({
        data: {
          id,
          caseId: found.id,
          generatedBy: userId,
          pdfUrl: fileName,
          reportNumber,
          version,
          sha256: digest,
          generatedAt,
        },
      });
    } catch (err) {
      deleteReportFile(fileName);
      throw err;
    }

    await appendAuditLog({
      caseId: found.id,
      userId,
      action: "GENERATE_REPORT",
      metadataJson: { reportId: id, reportNumber, version, sha256: digest },
    });

    return res.status(201).json({ success: true, data: publicReport(report) });
  } catch (error) {
    console.error("POST report error:", error);
    return res.status(500).json({ success: false, message: "Failed to generate the report." });
  }
});

/**
 * GET /api/cases/:id/reports/:reportId/pdf — download, after checking that the
 * stored file is still the one that was generated.
 */
router.get("/:reportId/pdf", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const found = await accessibleCase(req, res);
    if (!found) return;
    const report = await prisma.report.findFirst({
      where: { id: req.params.reportId as string, caseId: found.id },
    });
    const pdf = report && readReportFile(report.pdfUrl);
    if (!report || !pdf) {
      return res.status(404).json({ success: false, message: "Report file not found." });
    }
    if (report.sha256 && sha256(pdf) !== report.sha256) {
      console.error(`[6.10] Report ${report.id} does not match its recorded SHA-256`);
      return res.status(409).json({
        success: false,
        message: "The stored file no longer matches its record, so it was not opened.",
      });
    }

    await appendAuditLog({
      caseId: found.id,
      userId: req.user!.userId,
      action: "DOWNLOAD_REPORT",
      metadataJson: { reportId: report.id, reportNumber: report.reportNumber },
    });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Falsora_${report.reportNumber ?? report.id}.pdf"`
    );
    return res.send(pdf);
  } catch (error) {
    console.error("GET report pdf error:", error);
    return res.status(500).json({ success: false, message: "Failed to open the report." });
  }
});

export default router;

/**
 * POST /api/reports/verify — was this exact PDF issued by this system?
 * Multipart field `pdf`. Case details only for people who can open the case.
 */
export const reportVerifyRouter = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });

reportVerifyRouter.post(
  "/verify",
  (req, res, next) => {
    upload.single("pdf")(req, res, (err: unknown) =>
      err
        ? res.status(400).json({ success: false, message: "The file could not be read (15 MB maximum)." })
        : next()
    );
  },
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, message: "PDF file required (field name: pdf)." });
      }
      const digest = sha256(req.file.buffer);
      const report = await prisma.report.findFirst({
        where: { sha256: digest },
        include: { caseRef: { select: { ...CASE_ACCESS, title: true } } },
      });
      return res.json({
        success: true,
        data: {
          authentic: !!report,
          sha256: digest,
          ...(report
            ? {
                reportNumber: report.reportNumber,
                version: report.version,
                generatedAt: report.generatedAt,
                ...(canAccessCase(req.user, report.caseRef)
                  ? { case: { id: report.caseRef.id, title: report.caseRef.title } }
                  : {}),
              }
            : {}),
        },
      });
    } catch (error) {
      console.error("POST verify report error:", error);
      return res.status(500).json({ success: false, message: "Failed to verify the report." });
    }
  }
);
