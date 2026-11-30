import { prisma } from "../db";
import { riskBand } from "./analytics";

/**
 * Daily, weekly and monthly history in AnalyticsSnapshot (module 6.11). Unlike
 * the live statistics, it survives case deletion.
 */

export const PERIODS = ["DAILY", "WEEKLY", "MONTHLY"] as const;
export type Period = (typeof PERIODS)[number];

/** First day (UTC) of the period that contains the date. Weeks start on Monday. */
export function periodStart(period: Period, date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  if (period === "WEEKLY") d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (period === "MONTHLY") d.setUTCDate(1);
  return d.toISOString().slice(0, 10);
}

/**
 * Record the current totals. The row id is built from period, date and metric,
 * so repeating it updates the same rows instead of adding more.
 */
export async function takeSnapshot(now = new Date()): Promise<void> {
  // Live sessions are not analysed yet, so they are not forensic cases
  const where = { streamSessions: { none: {} } };
  const [total, statuses, risks, trust] = await Promise.all([
    prisma.case.count({ where }),
    prisma.case.groupBy({ by: ["status"], where, _count: { _all: true } }),
    prisma.case.groupBy({ by: ["riskLevel"], where, _count: { _all: true } }),
    prisma.case.aggregate({ where, _avg: { trustScore: true } }),
  ]);
  const status = (name: string) => statuses.find((s) => s.status === name)?._count._all ?? 0;

  const metrics: Record<string, number> = {
    total_cases: total,
    flagged_cases: status("Flagged"),
    verified_cases: status("Verified"),
    high_risk_cases: risks
      .filter((r) => riskBand(r.riskLevel) === "High")
      .reduce((sum, r) => sum + r._count._all, 0),
  };
  if (trust._avg.trustScore !== null) metrics.average_trust = trust._avg.trustScore;

  await prisma.$transaction(
    PERIODS.flatMap((period) => {
      const start = periodStart(period, now);
      return Object.entries(metrics).map(([metricName, value]) => {
        const id = `${period}:${start}:${metricName}`;
        return prisma.analyticsSnapshot.upsert({
          where: { id },
          create: { id, metricName, value, period, createdAt: new Date(`${start}T00:00:00Z`) },
          update: { value },
        });
      });
    })
  );
}

/** Snapshots of one period, oldest first, one entry per date. */
export async function loadHistory(period: Period, limit: number) {
  const rows = await prisma.analyticsSnapshot.findMany({
    where: { period, id: { startsWith: `${period}:` } },
    orderBy: { createdAt: "desc" },
    // At most 5 metrics per date
    take: limit * 5,
  });
  const byDate = new Map<string, Record<string, number>>();
  for (const row of rows) {
    const date = row.createdAt.toISOString().slice(0, 10);
    byDate.set(date, { ...byDate.get(date), [row.metricName]: row.value });
  }
  return [...byDate]
    .map(([date, metrics]) => ({ date, ...metrics }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-limit);
}

const HOUR_MS = 60 * 60 * 1000;

/** Keep today's snapshot current while the server runs. */
export function startSnapshotSchedule(): void {
  const run = () =>
    takeSnapshot().catch((err) =>
      console.warn("[6.11] Snapshot failed:", err instanceof Error ? err.message : err)
    );
  setTimeout(run, 10_000).unref();
  setInterval(run, HOUR_MS).unref();
}
