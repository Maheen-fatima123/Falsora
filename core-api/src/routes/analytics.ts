import { Router, type Request, type Response } from "express";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { requirePermission, type AuthenticatedRequest } from "../middleware/auth";
import {
  addDays,
  CASE_STATUSES,
  casesToCsv,
  computeAnalytics,
  dayIn,
  daysBetween,
  RISK_BANDS,
  riskBand,
  type CaseRow,
} from "../services/analytics";
import { loadHistory, PERIODS, type Period } from "../services/analyticsSnapshots";

/**
 * Module 6.11. Administrators and reviewers only. Reviewers see system totals,
 * but individual performance and case rows only for themselves.
 */
const router = Router();
router.use(requirePermission("analytics:read"));

const DEFAULT_DAYS = 30;
const MAX_DAYS = 366;

interface Filters {
  from: string;
  to: string;
  timeZone: string;
  status: string | null;
  risk: string | null;
}

function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}

/** Returns the filters, or a message saying what is wrong with them. */
function parseFilters(query: Request["query"]): Filters | string {
  const text = (key: string) => {
    const v = query[key];
    return typeof v === "string" && v !== "" ? v : null;
  };

  const timeZone = text("tz") ?? "UTC";
  let today: string;
  try {
    today = dayIn(timeZone)(new Date());
  } catch {
    return "Unknown time zone.";
  }

  const to = text("to") ?? today;
  if (!isDay(to)) return "to must be a date (YYYY-MM-DD).";
  const from = text("from") ?? addDays(to, 1 - DEFAULT_DAYS);
  if (!isDay(from)) return "from must be a date (YYYY-MM-DD).";
  if (from > to) return "from must not be after to.";
  if (from < addDays(to, 1 - MAX_DAYS)) return `The range can be at most ${MAX_DAYS} days.`;

  const status = text("status");
  if (status && !(CASE_STATUSES as readonly string[]).includes(status)) return "Unknown status.";
  const risk = text("risk");
  if (risk && !(RISK_BANDS as readonly string[]).includes(risk)) return "Unknown risk level.";

  return { from, to, timeZone, status, risk };
}

/**
 * Cases created within the range. The database query is a day wider on each
 * side than any time zone needs; the exact local day is checked afterwards.
 */
async function loadCases(f: Filters, extra: Prisma.CaseWhereInput = {}): Promise<CaseRow[]> {
  const rows = await prisma.case.findMany({
    where: {
      ...extra,
      // Live sessions are not analysed yet, so they are not forensic cases
      streamSessions: { none: {} },
      ...(f.status ? { status: f.status } : {}),
      createdAt: {
        gte: new Date(`${addDays(f.from, -1)}T00:00:00Z`),
        lt: new Date(`${addDays(f.to, 2)}T00:00:00Z`),
      },
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      status: true,
      riskLevel: true,
      trustScore: true,
      createdAt: true,
      assignedTo: true,
      verdicts: { select: { finalVerdict: true, decidedAt: true, ruleTraceJson: true } },
      jobs: { select: { status: true, updatedAt: true } },
      mediaAssets: {
        select: {
          forgeryResults: {
            select: {
              manipulationType: true,
              confidenceScore: true,
              rawOutputJson: true,
              createdAt: true,
            },
          },
        },
      },
      auditLogs: {
        where: { action: { in: ["ASSIGN_REVIEWER", "AUTO_ASSIGN_REVIEWER", "UPDATE_STATUS"] } },
        select: { action: true, timestamp: true, metadataJson: true },
      },
      _count: { select: { reports: true } },
    },
  });

  const toDay = dayIn(f.timeZone);
  return rows
    .filter((c) => {
      const day = toDay(c.createdAt);
      return day >= f.from && day <= f.to && (!f.risk || riskBand(c.riskLevel) === f.risk);
    })
    .map(({ mediaAssets, _count, ...c }) => ({
      ...c,
      forgery: mediaAssets.flatMap((m) => m.forgeryResults),
      reportCount: _count.reports,
    }));
}

/** Same filters, the period of equal length just before. */
async function countPrevious(f: Filters): Promise<number> {
  const length = daysBetween(f.from, f.to).length;
  const from = addDays(f.from, -length);
  const to = addDays(f.from, -1);
  const rows = await prisma.case.findMany({
    where: {
      streamSessions: { none: {} },
      ...(f.status ? { status: f.status } : {}),
      createdAt: {
        gte: new Date(`${addDays(from, -1)}T00:00:00Z`),
        lt: new Date(`${addDays(to, 2)}T00:00:00Z`),
      },
    },
    select: { createdAt: true, riskLevel: true },
  });
  const toDay = dayIn(f.timeZone);
  return rows.filter((c) => {
    const day = toDay(c.createdAt);
    return day >= from && day <= to && (!f.risk || riskBand(c.riskLevel) === f.risk);
  }).length;
}

async function loadReviewers() {
  return prisma.user.findMany({
    where: { isActive: true, role: { name: "Reviewer" } },
    select: { id: true, name: true },
  });
}

/**
 * GET /api/analytics/dashboard?from&to&tz&status&risk
 */
router.get("/dashboard", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const filters = parseFilters(req.query);
    if (typeof filters === "string") {
      return res.status(400).json({ success: false, message: filters });
    }
    const [cases, previousCases, reviewers] = await Promise.all([
      loadCases(filters),
      countPrevious(filters),
      loadReviewers(),
    ]);
    const isAdmin = req.user!.role === "Administrator";
    const stats = computeAnalytics(
      cases,
      isAdmin ? reviewers : reviewers.filter((r) => r.id === req.user!.userId),
      filters
    );
    return res.json({ success: true, data: { filters, previousCases, ...stats } });
  } catch (error) {
    console.error("Error in GET /api/analytics/dashboard:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch analytics." });
  }
});

/**
 * GET /api/analytics/export.csv — same filters, one row per case.
 * Reviewers get only the cases assigned to them.
 */
router.get("/export.csv", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const filters = parseFilters(req.query);
    if (typeof filters === "string") {
      return res.status(400).json({ success: false, message: filters });
    }
    const isAdmin = req.user!.role === "Administrator";
    const [cases, users] = await Promise.all([
      loadCases(filters, isAdmin ? {} : { assignedTo: req.user!.userId }),
      prisma.user.findMany({ select: { id: true, name: true } }),
    ]);
    const csv = casesToCsv(cases, new Map(users.map((u) => [u.id, u.name])), filters.timeZone);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="falsora-cases-${filters.from}-to-${filters.to}.csv"`
    );
    return res.send(csv);
  } catch (error) {
    console.error("Error in GET /api/analytics/export.csv:", error);
    return res.status(500).json({ success: false, message: "Failed to export." });
  }
});

/**
 * GET /api/analytics/history?period=DAILY&limit=30
 */
router.get("/history", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const period = (req.query.period ?? "DAILY") as Period;
    if (!PERIODS.includes(period)) {
      return res.status(400).json({ success: false, message: "Unknown period." });
    }
    const limit = Math.min(365, Math.max(1, Math.floor(Number(req.query.limit)) || 30));
    return res.json({ success: true, data: await loadHistory(period, limit) });
  } catch (error) {
    console.error("Error in GET /api/analytics/history:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch history." });
  }
});

/**
 * GET /api/analytics/reviewer/:reviewerId/cases
 * Cases assigned to a reviewer: their own, or anyone's for administrators.
 */
router.get("/reviewer/:reviewerId/cases", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const reviewerId = req.params.reviewerId as string;
    if (req.user!.role !== "Administrator" && req.user!.userId !== reviewerId) {
      return res
        .status(403)
        .json({ success: false, message: "You can only view your own assigned cases." });
    }
    const cases = await prisma.case.findMany({
      where: { assignedTo: reviewerId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        title: true,
        status: true,
        riskLevel: true,
        trustScore: true,
        createdAt: true,
      },
    });
    return res.json({ success: true, data: cases });
  } catch (error) {
    console.error("Error in GET /api/analytics/reviewer/:reviewerId/cases:", error);
    return res.status(500).json({ success: false, message: "Failed to fetch reviewer cases." });
  }
});

export default router;
