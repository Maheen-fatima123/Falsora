-- Module 6.10: report number, version and file hash.

-- AlterTable
ALTER TABLE "reports" ADD COLUMN "report_number" TEXT,
ADD COLUMN "sha256" TEXT,
ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

-- CreateIndex
CREATE UNIQUE INDEX "reports_report_number_key" ON "reports"("report_number");
