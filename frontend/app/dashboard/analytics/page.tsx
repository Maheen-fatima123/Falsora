"use client";

import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Download, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { fetchApi } from "@/lib/api";
import {
  ANALYTICS_API,
  CASE_STATUSES,
  comparison,
  duration,
  filterQuery,
  localDay,
  percent,
  RISK_BANDS,
  RISK_COLOR,
  seconds,
  trendColumns,
  type Analytics,
  type Filters,
  type HistoryPoint,
} from "@/lib/analytics";

const PRESETS = [7, 30, 90];
const PERIODS = ["DAILY", "WEEKLY", "MONTHLY"] as const;
type Period = (typeof PERIODS)[number];

const INK = {
  light: { grid: "#e7e7e7", text: "#666666", surface: "#ffffff", series: ["#257de0", "#f47230", "#00b894"] },
  dark: { grid: "#303030", text: "#9c9c9c", surface: "#191919", series: ["#338ced", "#e76624", "#00a888"] },
};

const HISTORY_SERIES = [
  { key: "total_cases", label: "All cases" },
  { key: "flagged_cases", label: "Flagged" },
  { key: "verified_cases", label: "Verified" },
] as const;

const SELECT_CLASS = "h-8 rounded-lg border border-border bg-background px-2 text-sm";

function message(e: unknown, fallback: string): string {
  return (e instanceof Error && e.message) || fallback;
}

async function getJson<T>(path: string, signal: AbortSignal): Promise<T> {
  const res = await fetchApi(`${ANALYTICS_API}${path}`, { signal });
  const body = await res.json();
  if (!res.ok || !body.success) throw new Error(body.message || body.error || "Request failed");
  return body.data as T;
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <Card>
      <CardHeader className="pb-0">
        <CardDescription>{label}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="text-3xl font-semibold">{value}</div>
        <p className="mt-1 text-xs text-muted-foreground">{note}</p>
      </CardContent>
    </Card>
  );
}

/** Horizontal bars in one colour, or one colour per row. Values are always printed. */
function BarList({ rows, color }: { rows: { label: string; value: number; color?: string }[]; color: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.label} className="text-sm">
          <div className="mb-1 flex justify-between gap-4">
            <span>{r.label}</span>
            <span className="tabular-nums">{r.value}</span>
          </div>
          <div className="h-3">
            <div
              className="h-full rounded-r"
              style={{ width: `${(r.value / max) * 100}%`, backgroundColor: r.color ?? color }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="grid grid-cols-2 gap-4">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="text-lg font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function AnalyticsPage() {
  const { resolvedTheme } = useTheme();
  const ink = resolvedTheme === "light" ? INK.light : INK.dark;

  const [filters, setFilters] = useState<Filters>(() => ({
    from: localDay(29),
    to: localDay(),
    status: "",
    risk: "",
  }));
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState("");
  // Which request the shown result belongs to; a mismatch means "loading"
  const [loadedKey, setLoadedKey] = useState("");
  const [reloads, setReloads] = useState(0);
  const [exporting, setExporting] = useState(false);

  const [period, setPeriod] = useState<Period>("DAILY");
  const [history, setHistory] = useState<HistoryPoint[] | null>(null);
  const [historyError, setHistoryError] = useState("");

  const query = filterQuery(filters);
  const requestKey = `${query}#${reloads}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    const abort = new AbortController();
    getJson<Analytics>(`/dashboard${query}`, abort.signal)
      .then((result) => {
        setData(result);
        setError("");
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(message(e, "Failed to load analytics."));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoadedKey(requestKey);
      });
    return () => abort.abort();
  }, [query, requestKey]);

  useEffect(() => {
    const abort = new AbortController();
    getJson<HistoryPoint[]>(`/history?period=${period}&limit=60`, abort.signal)
      .then((result) => {
        setHistory(result);
        setHistoryError("");
      })
      .catch((e) => {
        if (!abort.signal.aborted) setHistoryError(message(e, "Failed to load history."));
      });
    return () => abort.abort();
  }, [period, reloads]);

  const update = (change: Partial<Filters>) => setFilters((f) => ({ ...f, ...change }));

  const exportCsv = async () => {
    setExporting(true);
    try {
      const res = await fetchApi(`${ANALYTICS_API}/export.csv${query}`);
      if (!res.ok) throw new Error((await res.json()).message);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `falsora-cases-${filters.from}-to-${filters.to}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(message(e, "CSV export failed."));
    } finally {
      setExporting(false);
    }
  };

  const exportPdf = async () => {
    if (!data) return;
    setExporting(true);
    try {
      // Loaded on demand: the PDF library is large
      const { buildAnalyticsPdf } = await import("@/lib/analytics-pdf");
      buildAnalyticsPdf(data).save(`falsora-analytics-${data.filters.from}-to-${data.filters.to}.pdf`);
    } catch (e) {
      toast.error(message(e, "PDF export failed."));
    } finally {
      setExporting(false);
    }
  };

  const axis = { stroke: ink.text, fontSize: 11, tickLine: false };
  const tooltip = {
    contentStyle: {
      backgroundColor: ink.surface,
      borderColor: ink.grid,
      borderRadius: 8,
      fontSize: 12,
    },
    itemStyle: { color: "var(--foreground)" },
    labelStyle: { color: "var(--foreground)" },
  };
  const legendText = (value: string) => <span className="text-xs text-muted-foreground">{value}</span>;

  const ready = !loading && !error && data;
  const columns = data ? trendColumns(data.trend) : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((days) => {
          const active = filters.to === localDay() && filters.from === localDay(days - 1);
          return (
            <Button
              key={days}
              size="sm"
              variant={active ? "default" : "outline"}
              aria-pressed={active}
              onClick={() => update({ from: localDay(days - 1), to: localDay() })}
            >
              {days} days
            </Button>
          );
        })}
        <Input
          type="date"
          aria-label="From date"
          className="w-auto"
          value={filters.from}
          max={filters.to}
          onChange={(e) => e.target.value && update({ from: e.target.value })}
        />
        <span className="text-sm text-muted-foreground">to</span>
        <Input
          type="date"
          aria-label="To date"
          className="w-auto"
          value={filters.to}
          min={filters.from}
          onChange={(e) => e.target.value && update({ to: e.target.value })}
        />
        <select
          aria-label="Status"
          className={SELECT_CLASS}
          value={filters.status}
          onChange={(e) => update({ status: e.target.value })}
        >
          <option value="">All statuses</option>
          {CASE_STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select
          aria-label="Risk"
          className={SELECT_CLASS}
          value={filters.risk}
          onChange={(e) => update({ risk: e.target.value })}
        >
          <option value="">All risks</option>
          {RISK_BANDS.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <div className="ml-auto flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!ready || exporting}
            onClick={() => void exportCsv()}
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!ready || exporting}
            onClick={() => void exportPdf()}
          >
            <FileText className="h-3.5 w-3.5" /> PDF
          </Button>
        </div>
      </div>

      {loading && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      )}
      {!loading && error && (
        <div className="flex items-center gap-3 text-sm text-destructive">
          {error}
          <Button size="sm" variant="outline" onClick={() => setReloads((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}
      {ready && data.totals.cases === 0 && (
        <Card>
          <CardContent className="text-sm text-muted-foreground">
            No cases match these filters. Try a longer date range.
          </CardContent>
        </Card>
      )}

      {ready && columns && data.totals.cases > 0 && (
        <>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Stat
              label="Cases"
              value={String(data.totals.cases)}
              note={comparison(data.totals.cases, data.previousCases)}
            />
            <Stat
              label="Average trust score"
              value={percent(data.totals.averageTrust)}
              note="Higher means more authentic"
            />
            <Stat
              label="Reviewed by a person"
              value={String(data.totals.reviewed)}
              note={`${data.totals.reports} forensic report${data.totals.reports === 1 ? "" : "s"} generated`}
            />
            <Stat
              label="Average AI analysis time"
              value={seconds(data.totals.averageAnalysisMs)}
              note="Per analysed image"
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Cases over time</CardTitle>
              <CardDescription>
                New cases by risk level, {columns.weekly ? "per 7 days" : "per day"}.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={columns.points} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke={ink.grid} />
                    <XAxis dataKey="date" {...axis} minTickGap={30} />
                    <YAxis {...axis} allowDecimals={false} axisLine={false} />
                    <Tooltip {...tooltip} cursor={{ fill: ink.grid, opacity: 0.4 }} />
                    <Legend itemSorter={null} formatter={legendText} iconType="square" iconSize={10} />
                    {RISK_BANDS.map((band) => (
                      <Bar
                        key={band}
                        dataKey={band}
                        stackId="risk"
                        fill={RISK_COLOR[band]}
                        stroke={ink.surface}
                        strokeWidth={1}
                        maxBarSize={24}
                        isAnimationActive={false}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer text-muted-foreground">Show as table</summary>
                <div className="mt-2 max-h-64 overflow-auto">
                  <table className="w-full text-left text-xs tabular-nums">
                    <thead className="text-muted-foreground">
                      <tr>
                        <th className="py-1">Date</th>
                        {RISK_BANDS.map((b) => (
                          <th key={b}>{b}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {columns.points.map((p) => (
                        <tr key={p.date} className="border-t border-border/50">
                          <td className="py-1">{p.date}</td>
                          {RISK_BANDS.map((b) => (
                            <td key={b}>{p[b]}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </CardContent>
          </Card>

          <div className="grid gap-6 md:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>Risk level</CardTitle>
                <CardDescription>Decided by the decision engine.</CardDescription>
              </CardHeader>
              <CardContent>
                <BarList
                  color={ink.series[0]}
                  rows={RISK_BANDS.map((b) => ({ label: b, value: data.byRisk[b], color: RISK_COLOR[b] }))}
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Case status</CardTitle>
                <CardDescription>Where the cases are now.</CardDescription>
              </CardHeader>
              <CardContent>
                <BarList
                  color={ink.series[0]}
                  rows={CASE_STATUSES.map((s) => ({ label: s, value: data.byStatus[s] }))}
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Forgery types</CardTitle>
                <CardDescription>Strongest AI signal, when it is 50% or more.</CardDescription>
              </CardHeader>
              <CardContent>
                <BarList
                  color={ink.series[0]}
                  rows={data.forgeryTypes.map((t) => ({ label: t.label, value: t.count }))}
                />
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Verification pipeline</CardTitle>
                <CardDescription>Latest run of each case.</CardDescription>
              </CardHeader>
              <CardContent>
                <Facts
                  rows={[
                    ["Success rate", percent(data.pipeline.successRate)],
                    ["Completed", String(data.pipeline.completed)],
                    ["Failed", String(data.pipeline.failed)],
                    ["In progress", String(data.pipeline.processing)],
                  ]}
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>AI and reviewer agreement</CardTitle>
                <CardDescription>
                  Reviewers mostly see flagged cases, so this is not overall AI accuracy.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Facts
                  rows={[
                    ["Reviewer agreed with AI", percent(data.agreement.agreementRate)],
                    ["Reviews compared", String(data.agreement.compared)],
                    ["AI flags overturned", percent(data.agreement.overturnRate)],
                    ["Overturned", `${data.agreement.aiFlagsOverturned} of ${data.agreement.aiFlagged}`],
                  ]}
                />
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Reviewer performance</CardTitle>
              <CardDescription>
                Average time runs from assignment to the latest decision. Reviewers see only their own row.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {data.reviewers.length === 0 ? (
                <p className="text-sm text-muted-foreground">No reviewers to show.</p>
              ) : (
                <table className="w-full text-left text-sm tabular-nums">
                  <thead className="text-xs text-muted-foreground">
                    <tr>
                      {["Reviewer", "Open", "Decided", "Verified", "Flagged", "Overturned AI", "Average time"].map(
                        (h) => (
                          <th key={h} className="py-2 pr-4 font-medium">
                            {h}
                          </th>
                        )
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {data.reviewers.map((r) => (
                      <tr key={r.id} className="border-t border-border/50">
                        <td className="py-2 pr-4">{r.name}</td>
                        <td>{r.open}</td>
                        <td>{r.decided}</td>
                        <td>{r.verified}</td>
                        <td>{r.flagged}</td>
                        <td>{r.overturned}</td>
                        <td>{duration(r.averageHours)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <Card>
        <CardHeader>
          <CardTitle>History</CardTitle>
          <CardDescription>
            Totals recorded over time for the whole system, not affected by the filters above.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex gap-2">
            {PERIODS.map((p) => (
              <Button
                key={p}
                size="sm"
                variant={period === p ? "default" : "outline"}
                aria-pressed={period === p}
                onClick={() => setPeriod(p)}
              >
                {p.charAt(0) + p.slice(1).toLowerCase()}
              </Button>
            ))}
          </div>
          {historyError ? (
            <p className="text-sm text-destructive">{historyError}</p>
          ) : history === null ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : history.length < 2 ? (
            <p className="text-sm text-muted-foreground">
              {history.length === 0
                ? "Nothing recorded yet. The first snapshot is taken shortly after the API starts."
                : `First snapshot (${history[0].date}): ${history[0].total_cases ?? 0} cases, ${
                    history[0].flagged_cases ?? 0
                  } flagged, ${history[0].verified_cases ?? 0} verified. The chart appears after the next one.`}
            </p>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={history} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={ink.grid} />
                  <XAxis dataKey="date" {...axis} minTickGap={30} />
                  <YAxis {...axis} allowDecimals={false} axisLine={false} />
                  <Tooltip {...tooltip} />
                  <Legend itemSorter={null} formatter={legendText} iconType="plainline" />
                  {HISTORY_SERIES.map((s, i) => (
                    <Line
                      key={s.key}
                      dataKey={s.key}
                      name={s.label}
                      stroke={ink.series[i]}
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 4, stroke: ink.surface, strokeWidth: 2 }}
                      isAnimationActive={false}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          {history && history.length >= 2 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">Show as table</summary>
              <div className="mt-2 max-h-64 overflow-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th className="py-1">Date</th>
                      {HISTORY_SERIES.map((s) => (
                        <th key={s.key}>{s.label}</th>
                      ))}
                      <th>High risk</th>
                      <th>Average trust</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h) => (
                      <tr key={h.date} className="border-t border-border/50">
                        <td className="py-1">{h.date}</td>
                        {HISTORY_SERIES.map((s) => (
                          <td key={s.key}>{h[s.key] ?? "—"}</td>
                        ))}
                        <td>{h.high_risk_cases ?? "—"}</td>
                        <td>{percent(h.average_trust ?? null)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
