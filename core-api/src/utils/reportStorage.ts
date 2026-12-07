import fs from "node:fs";
import path from "node:path";

/**
 * Forensic report files (module 6.10). They live outside /uploads because that
 * folder is served to anyone without a login.
 */
const reportsDir = path.join(process.cwd(), "private", "reports");
const legacyDir = path.join(process.cwd(), "uploads", "reports");

export function writeReportFile(fileName: string, pdf: Buffer): void {
  fs.mkdirSync(reportsDir, { recursive: true });
  fs.writeFileSync(path.join(reportsDir, fileName), pdf);
}

/** The stored file, or null when it is missing. Only the base name is used. */
export function readReportFile(pdfUrl: string): Buffer | null {
  try {
    return fs.readFileSync(path.join(reportsDir, path.basename(pdfUrl)));
  } catch {
    return null;
  }
}

export function deleteReportFile(pdfUrl: string): void {
  try {
    fs.unlinkSync(path.join(reportsDir, path.basename(pdfUrl)));
  } catch {
    /* already gone */
  }
}

/** Reports saved by earlier versions were public; move them out of /uploads. */
export function moveLegacyReports(): void {
  try {
    if (!fs.existsSync(legacyDir)) return;
    fs.mkdirSync(reportsDir, { recursive: true });
    for (const name of fs.readdirSync(legacyDir)) {
      fs.renameSync(path.join(legacyDir, name), path.join(reportsDir, name));
    }
  } catch (err) {
    console.warn("[6.10] Could not move old reports:", err);
  }
}
