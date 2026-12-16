import { createRequire } from "node:module";
import PDFDocument from "pdfkit";
import type { ReportData } from "./reportData";
import { VERDICT_LABELS, type FinalVerdict } from "../utils/verdicts";

/** Module 6.10 — draws a forensic report. No database or disk access. */

const require = createRequire(import.meta.url);
const font = (name: string) => require.resolve(`dejavu-fonts-ttf/ttf/${name}.ttf`);

const MARGIN = 50;
const WIDTH = 595.28 - MARGIN * 2;
const BOTTOM = 841.89 - 60;

const INK = "#0f172a";
const MUTED = "#64748b";
const LINE = "#e2e8f0";
const RISK_COLOR: Record<string, string> = { Low: "#15803d", Medium: "#b45309", High: "#b91c1c" };

export interface ReportInfo {
  reportNumber: string;
  version: number;
  generatedAt: Date;
  generatedBy: string;
}

const NONE = "Not available";
const pct = (v: number | null) => (v === null ? NONE : `${Math.round(v * 1000) / 10}%`);
const when = (d: Date) => `${d.toISOString().slice(0, 19).replace("T", " ")} UTC`;

export function renderReportPdf(data: ReportData, info: ReportInfo): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4",
    margin: MARGIN,
    bufferPages: true,
    info: { Title: `Falsora forensic report ${info.reportNumber}`, Author: "Falsora" },
  });
  doc.registerFont("regular", font("DejaVuSans"));
  doc.registerFont("bold", font("DejaVuSans-Bold"));
  doc.registerFont("mono", font("DejaVuSansMono"));

  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const room = (height: number) => {
    if (doc.y + height > BOTTOM) doc.addPage();
  };
  let section = 0;
  const heading = (title: string) => {
    room(70);
    doc.moveDown(0.9);
    doc.font("bold").fontSize(12).fillColor(INK).text(`${++section}. ${title}`, MARGIN);
    doc.moveDown(0.35);
  };
  const paragraph = (value: string, color = INK) => {
    doc.font("regular").fontSize(9);
    room(Math.min(doc.heightOfString(value, { width: WIDTH }), 60));
    doc.fillColor(color).text(value, MARGIN, doc.y, { width: WIDTH });
    doc.moveDown(0.3);
  };
  const row = (label: string, value: string, options: { color?: string; mono?: boolean } = {}) => {
    const labelWidth = 130;
    const valueWidth = WIDTH - labelWidth;
    const valueFont = options.mono ? "mono" : "regular";
    const size = options.mono ? 8 : 9;
    const height = doc.font(valueFont).fontSize(size).heightOfString(value, { width: valueWidth });
    room(height + 6);
    const y = doc.y;
    doc.font("regular").fontSize(9).fillColor(MUTED).text(label, MARGIN, y, { width: labelWidth - 8 });
    const afterLabel = doc.y;
    doc
      .font(valueFont)
      .fontSize(size)
      .fillColor(options.color ?? INK)
      .text(value, MARGIN + labelWidth, y, { width: valueWidth });
    const end = Math.max(doc.y, afterLabel) + 2;
    doc.moveTo(MARGIN, end).lineTo(MARGIN + WIDTH, end).lineWidth(0.5).strokeColor(LINE).stroke();
    doc.x = MARGIN;
    doc.y = end + 4;
  };
  const bullets = (items: string[]) => items.forEach((i) => paragraph(`•  ${i}`));

  // ---- Title ----
  doc.font("bold").fontSize(20).fillColor(INK).text("FALSORA", MARGIN, MARGIN);
  doc.font("regular").fontSize(10).fillColor(MUTED).text("Digital forensic report");
  doc.moveDown(0.8);
  row("Report number", `${info.reportNumber} (version ${info.version})`);
  row("Generated", `${when(info.generatedAt)} by ${info.generatedBy}`);
  row("Case", `${data.title}\n${data.caseId}`);
  row("Submitted", `${when(data.createdAt)}${data.submittedBy ? ` by ${data.submittedBy}` : ""}`);
  row("Mode", data.accessMode === "public" ? "Public verification" : "Organizational");

  // ---- 1 ----
  heading("Result");
  row(
    "Verdict",
    data.verdict ? (VERDICT_LABELS[data.verdict as FinalVerdict] ?? data.verdict) : "No verdict recorded"
  );
  row(
    "Basis",
    data.reviewed
      ? "Decision by a human reviewer"
      : data.verdict
        ? `Automated result, not reviewed by a person (confidence ${pct(data.verdictConfidence)})`
        : NONE
  );
  row("Case status", data.status);
  const risk = data.riskLevel;
  row("Automated risk level", risk ?? NONE, risk && RISK_COLOR[risk] ? { color: RISK_COLOR[risk]! } : {});
  row("Automated trust score", pct(data.trustScore));

  // ---- 2 ----
  heading("Evidence file");
  if (data.evidence) {
    const e = data.evidence;
    row("File name", e.fileName ?? NONE);
    row("SHA-256 (original)", e.sha256 ?? NONE, { mono: !!e.sha256 });
    row("Perceptual hash", e.dhash ?? NONE, { mono: !!e.dhash });
    row("Analysed as", `${e.format}${e.resolution ? `, ${e.resolution}` : ""}`);
    row("Uploaded", when(e.uploadedAt));
  } else {
    paragraph("This case has no uploaded evidence file.", MUTED);
  }

  // ---- 3 ----
  heading("AI analysis");
  if (data.ai) {
    row("Model", data.ai.model);
    row("Analysed", when(data.ai.analysedAt));
    row("Face detected", data.ai.faceDetected === null ? NONE : data.ai.faceDetected ? "Yes" : "No");
    for (const b of data.ai.branches) row(b.label, b.score === null ? "No score" : pct(b.score));
    if (data.ai.warnings.length) row("Warnings", data.ai.warnings.join("\n"));
    paragraph("Percentages are the model's estimated probability of that kind of manipulation.", MUTED);
  } else {
    paragraph("No AI result is recorded for this case.", MUTED);
  }

  // ---- 4 ----
  heading("Automated decision");
  if (data.decision) {
    for (const f of data.decision.factors) {
      row(f.label, `${pct(f.value)}${f.weight === null ? "" : ` (weight ${pct(f.weight)})`}`);
    }
    if (data.decision.weightedScore !== null) {
      row("Weighted score", `${pct(data.decision.weightedScore)}, before limits`);
    }
    row("Final trust score", pct(data.trustScore));
    doc.moveDown(0.3);
    bullets(data.decision.reasons.length ? data.decision.reasons : ["No rules were recorded."]);
  } else {
    paragraph("No automated decision is recorded for this case.", MUTED);
  }

  // ---- 5 ----
  heading("Source metadata");
  if (data.source) {
    row("Device", data.source.device);
    row("Finding", data.source.finding);
    row("Integrity score", pct(data.source.score));
    for (const [k, v] of data.source.fields) row(k, v);
  } else {
    paragraph("No source metadata is recorded for this case.", MUTED);
  }

  // ---- 6 ----
  heading("Visual evidence");
  if (data.images.length === 0) paragraph("No images are recorded for this case.", MUTED);
  for (const item of data.images) {
    const scale = item.image
      ? Math.min(330 / item.image.width, 240 / item.image.height, 1)
      : 0;
    const height = item.image ? item.image.height * scale : 0;
    room(height + 80);
    doc.font("bold").fontSize(9).fillColor(INK).text(item.title, MARGIN);
    paragraph(item.note, MUTED);
    if (item.image) {
      const y = doc.y;
      doc.image(item.image.jpeg, MARGIN, y, {
        width: item.image.width * scale,
        height,
      });
      doc.x = MARGIN;
      doc.y = y + height + 4;
      doc.font("mono").fontSize(7).fillColor(MUTED).text(`SHA-256 ${item.sha256}`, MARGIN, doc.y, { width: WIDTH });
    } else {
      paragraph("The stored image could not be read.", RISK_COLOR.High);
    }
    doc.moveDown(0.8);
  }

  // ---- 7 ----
  heading("Human review");
  if (data.reviews.length === 0) paragraph("No person has reviewed this case.", MUTED);
  for (const r of data.reviews) {
    row(when(r.at), `${r.decision}, by ${r.by}${r.comment ? `\nComment: ${r.comment}` : ""}`);
  }

  // ---- 8 (live cases only) ----
  if (data.live.length) {
    heading("Live session");
    for (const s of data.live) {
      row("Session", `${when(s.startedAt)} to ${s.endedAt ? when(s.endedAt) : "now"} (${s.status})`);
      row(
        "Stream quality",
        s.samples
          ? `${s.samples} samples, average ${Math.round(s.averageQuality!)}/100, ${s.poorSamples} poor`
          : "No samples recorded"
      );
      row(
        "Live deepfake scores",
        s.frames
          ? [
              `${s.frames} frames`,
              s.averageFake == null ? null : `average ${Math.round(s.averageFake * 100)}% fake`,
              s.rollingAuthenticity == null
                ? null
                : `rolling authenticity ${Math.round(s.rollingAuthenticity * 100)}%`,
              `${s.flaggedWindows} of ${s.rollingScores} windows flagged`,
            ]
              .filter(Boolean)
              .join(", ")
          : "None recorded. The camera frames were not scored."
      );
    }
  }

  // ---- 9 ----
  heading("Audit trail");
  for (const a of data.audit) {
    row(
      when(a.at),
      `${a.action}${a.detail ? ` (${a.detail})` : ""}\nby ${a.actor}\n` +
        (a.hashOk ? `Hash ${a.hash!.slice(0, 16)}… matches` : "HASH DOES NOT MATCH THE RECORD"),
      a.hashOk ? {} : { color: RISK_COLOR.High! }
    );
  }
  if (data.audit.length === 0) paragraph("No audit entries are recorded.", MUTED);
  paragraph(
    "Each entry's hash was recalculated from its case, user, action and time when this report was made. " +
      "The hash does not cover the details shown in brackets.",
    MUTED
  );

  // ---- 10 ----
  heading("Limits of this report");
  bullets([
    "AI scores are estimates. They can be wrong, especially for kinds of manipulation the models were not trained on.",
    "Missing metadata is common on social media and is not proof of manipulation.",
    "This report was produced by a student project. It is not a legal certification.",
    "To confirm this file is unchanged, use “Verify a report” in Falsora.",
  ]);

  // ---- Footer on every page ----
  const { start, count } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i++) {
    doc.switchToPage(i);
    // The footer sits inside the bottom margin, where text would start a new page
    doc.page.margins.bottom = 0;
    doc
      .font("regular")
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(`Falsora  |  ${info.reportNumber}  |  Page ${i - start + 1} of ${count}`, MARGIN, 808, {
        width: WIDTH,
        align: "center",
        lineBreak: false,
      });
  }
  doc.end();
  return done;
}
