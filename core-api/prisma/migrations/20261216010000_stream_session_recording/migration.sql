ALTER TABLE "stream_sessions" ADD COLUMN IF NOT EXISTS "record_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "stream_frames" ADD COLUMN IF NOT EXISTS "image_path" TEXT;
