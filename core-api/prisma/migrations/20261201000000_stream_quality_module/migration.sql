-- Module 6.15: full quality sample per log row.

-- AlterTable
ALTER TABLE "stream_quality_logs" ADD COLUMN "brightness" DOUBLE PRECISION,
ADD COLUMN "contrast" DOUBLE PRECISION,
ADD COLUMN "fps" DOUBLE PRECISION,
ADD COLUMN "height" INTEGER,
ADD COLUMN "issues" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "level" TEXT NOT NULL DEFAULT 'GOOD',
ADD COLUMN "quality_ok" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "score" DOUBLE PRECISION NOT NULL DEFAULT 100,
ADD COLUMN "sharpness" DOUBLE PRECISION,
ADD COLUMN "width" INTEGER;

-- CreateIndex
CREATE INDEX "stream_quality_logs_session_id_timestamp_idx" ON "stream_quality_logs"("session_id", "timestamp");
