-- Module 6.9: durable queue, retries and ownership for verification jobs.

-- AlterTable
ALTER TABLE "verification_jobs" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "next_attempt_at" TIMESTAMP(3),
ADD COLUMN "run_token" TEXT;

-- CreateIndex
CREATE INDEX "verification_jobs_status_idx" ON "verification_jobs"("status");

-- CreateIndex
CREATE INDEX "verification_jobs_case_id_idx" ON "verification_jobs"("case_id");
