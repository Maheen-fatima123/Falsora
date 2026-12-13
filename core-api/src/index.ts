// Entry point for Falsora Core API
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import http from 'http';
import cookieParser from 'cookie-parser';
import path from 'path';

dotenv.config();

const app = express();
const port = Number(process.env.PORT) || 4000;

import authRoutes from './routes/auth';
import casesRoutes from './routes/cases';
import streamsRoutes from './routes/streams';
import analyticsRoutes from './routes/analytics';
import notificationsRoutes from './routes/notifications';
import { requireAuth, verifyCsrf } from './middleware/auth';
import { attachLiveWebSocket } from './ws/liveSession';
import { reportVerifyRouter } from './routes/reports';
import { moveLegacyReports } from './utils/reportStorage';
import { startVerificationWorker } from './services/verificationPipeline';
import { startSnapshotSchedule } from './services/analyticsSnapshots';

// Middleware
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      callback(null, true);
    } else {
      callback(null, true);
    }
  },
  credentials: true,
}));
app.use(express.json({ limit: '3mb' }));
app.use(cookieParser());
app.use(verifyCsrf);
moveLegacyReports(); // 6.10: reports must not be in the public folder
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));
// Grad-CAM overlays (module 6.7) are written by the ai-engine process to
// <repo root>/gradcam (falsora_ai.config.Config.paths.gradcam), not under
// core-api/uploads — serve that directory directly so heatmapUrl values
// saved by cases.ts (/gradcam/<file>.png) actually resolve.
app.use('/gradcam', express.static(path.join(__dirname, '..', '..', 'gradcam')));

import { prisma } from './db';

// Routes
app.use('/api/auth', authRoutes);                             // public
app.use('/api/cases', requireAuth, casesRoutes);              // protected
app.use('/api/reports', requireAuth, reportVerifyRouter);     // protected
app.use('/api/streams', streamsRoutes);                       // per-route auth (join invite is public)
app.use('/api/analytics', requireAuth, analyticsRoutes);      // protected
app.use('/api/notifications', requireAuth, notificationsRoutes); // protected
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', message: 'Falsora Core API is running!' });
});

const server = http.createServer(app);
attachLiveWebSocket(server);

server.listen(port, () => {
  console.log(`🚀 Core API Server running at http://localhost:${port}`);
  console.log(`📡 Live WebSocket at ws://localhost:${port}/ws/live`);
  startVerificationWorker(); // 6.9 resume unfinished analyses
  startSnapshotSchedule(); // 6.11 analytics history
});

// Keep prisma import used (side-effect init via db.ts)
void prisma;
