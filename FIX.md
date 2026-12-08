# Falsora — Module Gap Fixes Log

Living document. Updated every time a showcase-module gap is closed.
Showcase set: **6.1 · 6.2 · 6.3 · 6.6 · 6.7 · 6.8 · 6.9 · 6.10**

---

## Status overview

| Module | Status | Notes |
|--------|--------|-------|
| 6.1 Auth & RBAC | **Done (batch 1)** | Permissions + activity + forgot-password |
| 6.2 Media Processing | **Done (batch 1)** | Magic-byte validate + reject + preprocess |
| 6.3 Case Management | **Done (batch 1)** | Ownership + Verdict + auto-assign Flagged |
| 6.6 Forgery Detection | Pending | Retrain / scoped demo separate |
| 6.7 Interpretability | **Done (batch 1)** | Grad-CAM served + shown on case detail |
| 6.8 Decision Intelligence | **Done (batch 1)** | Low/Med/High + rule_trace + local fallback |
| 6.9 Orchestration | **Done (batch 1)** | VerificationJob stages + timeout + step UI |
| 6.10 Forensic Report | **Done (batch 1)** | Falsora PDF + Grad-CAM + DB-linked Report |
| 6.11 Reporting & Analytics | **Done** | Real data, filters, exports, history |
| 6.12 Notification & Alert | **Done** | Live trigger still to be called by 6.13/6.14 |
| 6.15 Stream Quality | **Done** | Bitrate/loss and 6.16 hand-off wait for 6.14 |

---

## 6.11 Reporting & Analytics

### Gaps addressed (2026-11-30)

1. **Real data** - every placeholder number removed from the page.
2. **Bugs** - Pending count, merged old/new risk names, days without cases.
3. **Statistics** - forgery types, pipeline, AI/reviewer agreement, reviewer performance.
4. **Filters** - date range (viewer's time zone), status, risk.
5. **Exports** - CSV (one row per case) and PDF summary.
6. **History** - daily/weekly/monthly `AnalyticsSnapshot` rows, refreshed hourly.
7. **Security** - `analytics:read` required; reviewers see only their own performance and cases.

Live sessions are excluded (not analysed yet). No schema change. Tests: `bun run test`.

---

## 6.15 Stream Quality Monitoring

### Built (2026-11-30)

1. **Measure** - browser: fps, resolution, latency, bitrate, packet loss; server: brightness, contrast, sharpness.
2. **Decide** - `assessQuality()` gives score, GOOD/FAIR/POOR and `qualityOk`; `StreamQualityMonitor` needs 3 samples in a row to change state.
3. **Store** - `StreamQualityLog` extended; `POST/GET /api/streams/:id/quality`.
4. **Alert** - `STREAM_QUALITY_POOR` through 6.12 when quality degrades.
5. **Screen** - `/dashboard/streams/:id` live monitor and session summary.
6. **Also fixed** - deleting a session that has logs.

### Integration for 6.14

- Pass `isStreamQualityOk(sessionId)` as `quality_ok` to `/ai/frame/score`.
- Pass the `RTCPeerConnection` to `useStreamQuality({ peerConnection })`.

### Apply

In `core-api`: `npx prisma db push`, `npx prisma generate`, then restart. Tests: `bun run test`.

---

## 6.12 Notification & Alert

### Gaps addressed (2026-11-30)

1. **Events** - reviewer decisions, reassignment, archive, reopen, delete, admin high-risk and pipeline-failure alerts.
2. **Bugs** - duplicate CASE_FLAGGED removed, submit and assignment wording fixed.
3. **Security** - read/delete limited to the owner; `case-event` is administrator only.
4. **UI** - 10 s polling, unread badge, critical pop-up, filters, paging, delete, mark all read, open case.
5. **Delivery** - saved severity, per-user preferences, optional SMTP email.
6. **Live** - `POST /api/streams/:id/alerts` and `notifyLiveAlert()`; nothing calls them until 6.13-6.16 are wired up.

### Apply

In `core-api`: `bun install`, `npx prisma db push`, `npx prisma generate`, then hard-restart core-api, decision-engine and frontend.

---

## 6.9 Verification Orchestration

### Batch 2 (2026-11-30) - replaces the in-memory pipeline of batch 1

1. **Durable queue** - `VerificationJob` is the queue; unfinished jobs resume after a restart (heartbeat + sweep).
2. **Retries** - 3 attempts with increasing waits for temporary failures; missing models and bad images are not retried.
3. **No late overwrite** - each run owns a `runToken`; results are saved in one transaction only if it still owns the job.
4. **Human decisions win** - a status set by a person during the analysis is kept.
5. **Limits** - 2 analyses at once; a job that keeps crashing the server stops after 3 attempts.
6. **Run again** - `POST /api/cases/:id/reanalyze` and a button on flagged cases (admin, assigned reviewer).
7. **Failed analysis is Medium, not High** - no AI evidence means no claim of manipulation.
8. **Live sessions** - ending one sends it to review; it is never auto-Verified.

Apply in `core-api`: `npx prisma db push`, `npx prisma generate`, restart.


### Gaps addressed (2026-09-27)

1. **Real VerificationJob tracking**
   - Creates `VerificationJob` on upload; stages `UPLOAD → FINGERPRINT → INTEGRITY → FORGERY → DECISION`.
   - Statuses: `PROCESSING` / `COMPLETED` / `FAILED` (+ `errorLog` on fail).
   - Exposed on `GET /api/cases/:id` as `verificationJob` (+ `progress` %).

2. **Dedicated orchestrator module**
   - `verificationPipeline.ts` sequences AI → trust → verdict → auto-assign (replaces inline `setTimeout` blob).
   - Outer **90s timeout** → Flagged + auto-assign + author notify (no forever-Analyzing).

3. **Fail-safe behavior**
   - AI down → cautious score, never silent Verified.
   - Cross-user duplicate stays Flagged for review (`forceFlagged`).
   - Status transitions fail-closed locally when decision-engine is down (mirror of `orchestration.py`).

4. **Pipeline UI + notifications**
   - Case detail: stage chips + **Verification Pipeline** card.
   - Alerts page reads real `/api/notifications` (submit / complete / fail / assign).

### Files touched (6.9)

- `core-api/src/services/verificationPipeline.ts` *(new)*
- `core-api/src/utils/notify.ts` *(new)*
- `core-api/src/routes/cases.ts`
- `core-api/src/services/decisionEngine.ts`
- `decision-engine/modules/notifications.py`
- `decision-engine/main.py`
- `frontend/app/dashboard/cases/[id]/page.tsx`
- `frontend/app/dashboard/alerts/page.tsx`
- `FIX.md`

### How to verify

1. Upload image → case detail shows pipeline stages advancing (FORGERY → DECISION).
2. Open **Alerts** — see `CASE_SUBMITTED` then `ANALYSIS_COMPLETE` or `CASE_FLAGGED`.
3. Stop AI engine, upload again → job may `FAILED` or Flagged with cautious path; case leaves Analyzing.
4. Stop decision-engine → invalid PATCH (e.g. Verified→Flagged) is rejected via local rules.

---

## 6.8 Decision Intelligence Engine

### Batch 2 (2026-11-30) - replaces the batch 1 scoring where they differ

1. **Evidence cap** - forgery >= 70% is always High; 40-70% is never Low. Clean metadata no longer cancels AI evidence.
2. **EXIF rules run** - named flags outrank the integrity score; the worst flag decides. Missing EXIF is 0.70.
3. **No AI evidence** - a reply without any score is treated like AI down (review, INCONCLUSIVE), never Verified.
4. **Overrides recorded** - duplicate and AI-unavailable rules are in `rule_trace`.
5. **Verdicts** - confidence belongs to the verdict; a reviewer's decision is stored as theirs; the AI explanation stays visible after review.
6. **Rolling trust** - last 5 frames, at least 3, no verdict below that, offline fallback.
7. **UI** - plain-language reasons; invented 98%/99% confidence removed.
8. **Tests** - `trust_vectors.json` shared by Python and TypeScript.

Tests: `python -m unittest discover tests` (decision-engine), `bun run test` (core-api). No schema change. Existing cases keep their old scores.


### Gaps addressed (2026-09-27)

1. **Risk bands = Low / Medium / High** (scope wording)
   - `trust_engine.py` now returns `risk_level: Low|Medium|High` plus `legacy_risk_level` (Authentic/Uncertain/High-Risk).
   - Case `riskLevel` stores the new band; UI still understands legacy values.

2. **Fuller rule trace**
   - Response includes `rule_trace` (weights, thresholds, inputs, `rules_fired`, recommended status).
   - Persisted on `Verdict.ruleTraceJson` when AI decision completes.
   - Case detail exposes `decision` object + **Decision Intelligence** card (band, rules, factor breakdown).

3. **Better EXIF / fingerprint use**
   - Optional `integrity_score` and `fingerprint_kind` (`exact`/`near`) in `/trust-score`.
   - Missing EXIF treated as inconclusive (0.70), not harsh fail.
   - Near vs exact duplicate different penalties.

4. **Local fallback**
   - If decision-engine is down, `calculateTrustScoreLocal` in core-api applies the same rules so decisions still persist.

### Files touched (6.8)

- `decision-engine/modules/trust_engine.py`
- `decision-engine/main.py`
- `core-api/src/services/decisionEngine.ts`
- `core-api/src/routes/cases.ts`
- `core-api/src/utils/verdicts.ts`
- `core-api/prisma/schema.prisma` (comment)
- `frontend/app/dashboard/cases/[id]/page.tsx`
- `frontend/app/dashboard/cases/page.tsx`
- `frontend/app/dashboard/reviewer/page.tsx`
- `frontend/components/report-modal.tsx` (score notes → Low/Med/High)
- `FIX.md`

### How to verify

1. Ensure decision-engine (`:8001`) is running (or rely on fallback).
2. Upload an image → after analysis, case detail shows **Decision Intelligence** with Low/Medium/High.
3. Expand rules fired / factor %.
4. Stop decision-engine briefly → upload still gets a score (local fallback log in core-api).

---

## 6.10 Digital Forensic Report Generation

### Batch 2 (2026-11-30) - replaces the browser-made PDF of batch 1

1. **Server-made PDF** - `reportData.ts` reads the database, `reportPdf.ts` draws it. Uploaded PDFs are no longer accepted.
2. **Contents** - verdict and its basis, full SHA-256, AI scores, decision reasons, metadata (no GPS), image/Grad-CAM/ELA, reviewer comments, audit trail with hash check, live sessions, limits.
3. **Private files** - stored in `core-api/private/reports`, login and case access required. Old files are moved out of `/uploads/reports` at startup.
4. **Integrity** - report number, version and SHA-256; an altered stored file is refused; `POST /api/reports/verify`.
5. **Audit** - `GENERATE_REPORT` and `DOWNLOAD_REPORT`. Report files are deleted with their case.
6. **No invented values** - placeholder hash, resolution, format and camera removed from the API and case page.

Apply in `core-api`: `bun install`, `npx prisma db push`, `npx prisma generate`, restart.


### Gaps addressed (2026-09-27)

1. **Branding**
   - Replaced TITLI FORENSICS → **FALSORA** in PDF + modal preview.
   - Filename `Falsora_Forensic_Report_*.pdf`.

2. **Real case signals (not hardcoded 99.2%)**
   - Deepfake / tampering scores, risk level, verdict, SHA-256, format, EXIF device, access mode.

3. **Grad-CAM in report**
   - Preview shows overlay image; PDF embeds Grad-CAM PNG when URL is available.

4. **Persist Report + pdfUrl**
   - `POST /api/cases/:id/reports` (multipart PDF) → `uploads/reports/` + Prisma `Report` row.
   - `GET /api/cases/:id/reports` lists linked PDFs.
   - Audit action `GENERATE_REPORT`.
   - Modal “Download & Save” uploads after local download; lists saved reports with open links.

### Files touched (6.10)

- `core-api/src/routes/reports.ts` *(new)*
- `core-api/src/routes/cases.ts` (mount nested reports router)
- `frontend/components/report-modal.tsx`
- `frontend/app/dashboard/cases/[id]/page.tsx`
- `FIX.md`

### How to verify

1. Open a finished case → View / Export Report.
2. Confirm FALSORA header + real scores + Grad-CAM if present.
3. Download & Save → file downloads; “Saved case reports” lists a PDF; open link works at `:4000/uploads/reports/...`.

---

## 6.7 AI Interpretability & Evidence Visualization

### Gaps addressed (2026-09-27)

1. **Heatmap not HTTP-served**
   - `publishExplanationArtifacts` copies Grad-CAM PNGs from AI `gradcam/` into
     `core-api/uploads/evidence/` and stores `/uploads/evidence/...` URLs.
   - Legacy absolute paths are migrated on `GET /api/cases/:id` via `ensurePublicMediaUrl`.

2. **Frontend never rendered Grad-CAM**
   - Case detail viewport modes: **Grad-CAM** (overlay) and **Heatmap** (raw).
   - Auto-opens Grad-CAM once when evidence first arrives.
   - Right panel **AI Interpretability** card with method/layer + jump buttons.

3. **Evidence metadata**
   - `explanationText` stored as JSON: method, targetLayer, overlayUrl, heatmapUrl, summary.
   - API returns `overlayUrl`, `rawHeatmapUrl`, `explanationMethod`, `faceDetected`.

### Still open for 6.7

- Tampering-branch localization heatmap (still deepfake-only by design).
- Serving evidence across machines if AI and core-api are not on the same disk
  (copy assumes shared/local filesystem).

### Files touched (6.7)

- `core-api/src/utils/evidenceAssets.ts` *(new)*
- `core-api/src/routes/cases.ts`
- `frontend/app/dashboard/cases/[id]/page.tsx`
- `FIX.md`

### How to verify

1. Upload a **face** image with ai-engine running + weights loaded.
2. Wait for analysis → case detail should switch to Grad-CAM and show the overlay.
3. Toggle Original / Grad-CAM / Heatmap.
4. Confirm PNGs appear under `core-api/uploads/evidence/`.

---

## 6.3 Case Management & Audit Trail

### Gaps addressed (2026-09-27)

1. **Ownership / access checks**
   - `canAccessCase` / `canDeleteCase` (`core-api/src/utils/caseAccess.ts`).
   - `GET /api/cases/:id` → 403 if User opens another user’s case; Reviewer only assigned or unassigned Flagged.
   - Delete (single + bulk): User may only delete own cases.

2. **Verdict records**
   - `writeCaseVerdict` (`core-api/src/utils/verdicts.ts`) on AI finish and human Approve/Reject.
   - Values: `GENUINE` / `MANIPULATED` / `INCONCLUSIVE` + `ruleTraceJson`.
   - Case detail returns `latestVerdict`.

3. **Public vs organizational**
   - Case detail exposes `accessMode` from author’s role (User = public).
   - Public User **cannot** PATCH status (no approve/reject/archive).

4. **Auto-queue Flagged → Reviewer (optional done)**
   - `autoAssignReviewer` picks least-loaded active Reviewer.
   - Runs after AI → Flagged and after human Flag without assignee.
   - Audit `AUTO_ASSIGN_REVIEWER` + notifications to reviewer and case author.
   - Reviewer list `scope=assigned` also includes **unassigned Flagged** for pickup.

5. **Assign hardening**
   - `POST /assign` requires Administrator + target must be Reviewer role.

### Files touched (6.3)

- `core-api/src/utils/caseAccess.ts` *(new)*
- `core-api/src/utils/verdicts.ts` *(new)*
- `core-api/src/utils/autoAssign.ts` *(new)*
- `core-api/src/routes/cases.ts`
- `frontend/app/dashboard/cases/[id]/page.tsx`
- `FIX.md`

### How to verify

1. Login as User → open only own case URLs (other id → 403).
2. Upload image that Flags → Reviewer home shows it; Settings/alerts may show assign notification.
3. Approve/Reject as Reviewer → `latestVerdict` on case detail.
4. User cannot Approve (API 403).

---

## 6.2 Media Processing & Validation

### Gaps addressed (2026-09-27)

1. **Extension-only filter**
   - Magic-byte detection for JPEG / PNG / WEBP (`core-api/src/media/validateUpload.ts`).
   - Extension must match content; declared MIME cross-checked.
   - Multer still does a first-pass extension gate + 10MB limit.

2. **Always `VALIDATED`**
   - Bad files return **HTTP 400** with `validation.status: "REJECTED"` and a reason code
     (`BAD_MAGIC`, `TOO_SMALL`, `EXT_MISMATCH`, …). No case row created.
   - Good files create `MediaAsset.validationStatus = "VALIDATED"` after the pipeline passes.

3. **No dedicated preprocess step**
   - `validateAndPreprocessImage` (`core-api/src/media/preprocessImage.ts`):
     EXIF-orient, downscale if edge &gt; 2048px, re-encode JPEG q=92 for analysis.
   - SHA-256 / EXIF / dHash use **original** bytes; AI gets **processed** buffer.
   - Stored file is the processed JPEG under `/uploads/processed-…`.

4. **Public vs org upload tag**
   - Response includes `accessMode: "public" | "organizational"` from the uploader role.
   - Audit log metadata includes `accessMode` + preprocess stats.

5. **Frontend**
   - Client-side 10MB check; shows server validation reason in the modal + toast.
   - Help text updated to match 10MB + content checks.

### Still open for 6.2 (later if needed)

- Persist a separate original file + processed file (currently only processed kept on disk).
- Public “temporary / minimal storage” TTL (still full Case for User).
- Deep virus/malware scanning (out of FYP scope).

### Files touched (6.2)

- `core-api/src/media/validateUpload.ts` *(new)*
- `core-api/src/media/preprocessImage.ts` *(new)*
- `core-api/src/routes/cases.ts` (upload route)
- `frontend/components/new-case-modal.tsx`
- `FIX.md`

### How to verify

1. Upload a normal JPG → case created, `validation.status` VALIDATED.
2. Rename a `.txt` to `.jpg` → 400 REJECTED (`BAD_MAGIC`).
3. Tiny &lt;64px image → 400 REJECTED (`TOO_SMALL`).
4. Core-api `--watch` should pick up TS changes (no prisma generate needed).

---

## 6.1 User Authentication and RBAC

### Gaps addressed (2026-09-27)

1. **Permission / RolePermission unused**
   - Added canonical permission names in `core-api/src/rbac/permissions.ts`.
   - Seed now upserts permissions and `RolePermission` grants (`core-api/prisma/seed.ts`).
   - New `requirePermission()` middleware (`core-api/src/middleware/auth.ts`).
   - JWT + `/api/auth/me` / login payload include `permissions[]`.
   - Admin user routes gated with `users:manage`; activity feed with `auth:activity:read`.

2. **No login/logout/user activity logs**
   - New Prisma model `AuthActivityLog` (`auth_activity_logs`).
   - Helper `logAuthActivity` (`core-api/src/utils/authActivity.ts`).
   - Events: `LOGIN_SUCCESS`, `LOGIN_FAIL`, `LOGOUT`, `REGISTER`, `PASSWORD_RESET`, `FORGOT_PASSWORD`.
   - Admin UI: Settings → **Auth activity** table (`GET /api/auth/activity`).

3. **Forgot password link dead**
   - `POST /api/auth/forgot-password` issues a temporary password for known emails (demo; no SMTP).
   - Login page dialog wired to that endpoint.

4. **Public vs organizational clarity**
   - Login/register/user list expose `mode: "public" | "organizational"` (`User` = public; Reviewer/Admin = org).
   - Frontend helper `accessMode()` / `hasPermission()` in `frontend/lib/rbac.ts`.
   - Settings user table shows public/org tag.

5. **Hardening**
   - Inactive accounts rejected at login.
   - `/users`, delete, reset-password require auth + `users:manage`.

### Still open for 6.1 (later if needed)

- Full multi-tenant **Organization** entity (not required for demo; mode flag is enough).
- SMTP email delivery for forgot-password (demo returns temp password in response).
- Wire `requirePermission` on every case route (role checks still dominate some paths).

### Bugfix (2026-09-27 evening) — activity empty in Admin Settings

**Cause:** Yes it is wired to Postgres (`auth_activity_logs`), but the running **core-api Bun process** still had an **old Prisma client** where `prisma.authActivityLog` was `undefined`. Writes failed silently; Settings fetch also failed (empty list, no toast).

**Fix:** Hard-restart core-api after `npx prisma generate` (file `--watch` does **not** reload `@prisma/client`). Settings now shows API errors and refreshes when the tab becomes visible.

```bash
# stop core-api terminal (Ctrl+C), then:
cd core-api
npx prisma generate
bun run --watch src/index.ts
```

Then: login as User → login as Admin (same browser OK; cookie switches to admin) → Settings → Refresh auth activity. You should see both `LOGIN_SUCCESS` rows.

### Apply locally

```bash
cd core-api
npx prisma db push
npx prisma generate
npx tsx prisma/seed.ts
# restart core-api (so AuthActivityLog + permission middleware load)
```

`seed.ts` now loads `.env` via `dotenv`. If seed fails with SCRAM password errors, confirm `DATABASE_URL` is set in `core-api/.env`.

Then: login as admin → **Settings → Auth activity**; try **Forgot password?** on the login page.

### Files touched (6.1)

- `core-api/prisma/schema.prisma`
- `core-api/prisma/seed.ts`
- `core-api/src/rbac/permissions.ts` *(new)*
- `core-api/src/utils/authActivity.ts` *(new)*
- `core-api/src/middleware/auth.ts`
- `core-api/src/routes/auth.ts`
- `frontend/lib/rbac.ts`
- `frontend/app/(auth)/login/page.tsx`
- `frontend/app/dashboard/settings/page.tsx`
- `FIX.md` *(this file)*

---

## Next up

Showcase modules for Mehreen’s batch are largely closed (**6.1–6.3, 6.7–6.10**). Optional polish: public TTL cases, SMTP forgot-password, or leave **6.6** to the AI owner.
