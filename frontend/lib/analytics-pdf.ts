import jsPDF from "jspdf";
import {
  CASE_STATUSES,
  comparison,
  duration,
  percent,
  RISK_BANDS,
  seconds,
  type Analytics,
} from "@/lib/analytics";

const MARGIN = 15;
const WIDTH = 210 - MARGIN * 2;
const BOTTOM = 282;

/** Build the analytics summary (6.11) as an A4 PDF. */
export function buildAnalyticsPdf(data: Analytics, generatedAt = new Date()): jsPDF {
  const pdf = new jsPDF("p", "mm", "a4");
  let y = 18;

  const room = (height: number) => {
    if (y + height > BOTTOM) {
      pdf.addPage();
      y = 18;
    }
  };

  const table = (title: string, header: string[], rows: string[][]) => {
    room(20);
    y += 4;
    pdf.setFont("helvetica", "bold").setFontSize(11).setTextColor(15, 23, 42);
    pdf.text(title, MARGIN, y);
    y += 6;

    // First column is wider; the rest share what is left
    const first = header.length > 2 ? 46 : WIDTH / 2;
    const other = (WIDTH - first) / (header.length - 1);
    const line = (cells: string[], bold: boolean) => {
      room(6);
      pdf.setFont("helvetica", bold ? "bold" : "normal").setFontSize(9);
      if (bold) pdf.setTextColor(100, 116, 139);
      else pdf.setTextColor(15, 23, 42);
      cells.forEach((cell, i) => {
        const fitted = pdf.splitTextToSize(cell, (i === 0 ? first : other) - 2)[0] ?? "";
        pdf.text(fitted, i === 0 ? MARGIN : MARGIN + first + other * (i - 1), y);
      });
      pdf.setDrawColor(226, 232, 240).line(MARGIN, y + 1.8, MARGIN + WIDTH, y + 1.8);
      y += 6;
    };
    line(header, true);
    rows.forEach((r) => line(r, false));
  };

  pdf.setFont("helvetica", "bold").setFontSize(18).setTextColor(15, 23, 42);
  pdf.text("FALSORA", MARGIN, y);
  pdf.setFont("helvetica", "normal").setFontSize(10).setTextColor(100, 116, 139);
  y += 6;
  pdf.text("Analytics report", MARGIN, y);
  y += 5;
  const { filters: f, totals, pipeline, agreement } = data;
  pdf.text(
    `${f.from} to ${f.to} (${f.timeZone}) | status: ${f.status ?? "all"} | risk: ${f.risk ?? "all"}`,
    MARGIN,
    y
  );
  y += 5;
  pdf.text(`Generated ${generatedAt.toLocaleString()}`, MARGIN, y);
  y += 3;

  const count = (n: number) => String(n);
  table("Summary", ["Measure", "Value"], [
    ["Cases", `${totals.cases} (${comparison(totals.cases, data.previousCases)})`],
    ["Average trust score", percent(totals.averageTrust)],
    ["Cases reviewed by a person", count(totals.reviewed)],
    ["Forensic reports generated", count(totals.reports)],
    ["Average AI analysis time", seconds(totals.averageAnalysisMs)],
  ]);
  table("Cases by risk", ["Risk", "Cases"], RISK_BANDS.map((r) => [r, count(data.byRisk[r])]));
  table("Cases by status", ["Status", "Cases"], CASE_STATUSES.map((s) => [s, count(data.byStatus[s])]));
  table("Detected forgery types", ["Type", "Cases"], data.forgeryTypes.map((t) => [t.label, count(t.count)]));
  table("Verification pipeline", ["Result", "Cases"], [
    ["Completed", count(pipeline.completed)],
    ["Failed", count(pipeline.failed)],
    ["In progress", count(pipeline.processing)],
    ["Success rate", percent(pipeline.successRate)],
  ]);
  table("AI and reviewer agreement", ["Measure", "Value"], [
    ["Reviews compared with the AI", count(agreement.compared)],
    ["Reviewer agreed with the AI", percent(agreement.agreementRate)],
    ["AI flags overturned", `${agreement.aiFlagsOverturned} of ${agreement.aiFlagged}`],
  ]);
  table(
    "Reviewer performance",
    ["Reviewer", "Open", "Decided", "Verified", "Flagged", "Overturned", "Avg. time"],
    data.reviewers.length
      ? data.reviewers.map((r) => [
          r.name,
          count(r.open),
          count(r.decided),
          count(r.verified),
          count(r.flagged),
          count(r.overturned),
          duration(r.averageHours),
        ])
      : [["No reviewers", "", "", "", "", "", ""]]
  );

  return pdf;
}
