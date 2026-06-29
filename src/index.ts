import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import multer from 'multer';
import path from 'path';
import fs from 'fs';

// Routes
import { scanRouter } from './api/rest/scan.routes';
import { reportRouter } from './api/rest/report.routes';
import { authRouter } from './api/rest/auth.routes';
import { billingRouter } from './api/rest/billing.routes';
import { projectRouter } from './api/rest/project.routes';

// Worker + Queue
import { createScanWorker, closeWorker } from './workers/scan.worker';
import { closeQueue } from './config/queue';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(',').map(s => s.trim());

// ─── Middleware ────────────────────────────────────────────────────────────
app.use(helmet({
  // Disable CSP for SSE compatibility
  contentSecurityPolicy: false,
}));

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, curl, Postman)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
      return callback(null, true);
    }
    callback(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

// Raw body for Stripe webhooks (must be before express.json())
app.use('/api/billing/webhook', express.raw({ type: 'application/json' }));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// ─── Upload Directory ──────────────────────────────────────────────────────
const uploadDir = path.join(__dirname, '../uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

// ─── Health Check ──────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'PerfDoctor AI Backend',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    demoMode: process.env.SUPABASE_SERVICE_ROLE_KEY === process.env.SUPABASE_ANON_KEY,
  });
});

// ─── API Routes ────────────────────────────────────────────────────────────
app.use('/api/scan', scanRouter);
app.use('/api/report', reportRouter);
app.use('/api/auth', authRouter);
app.use('/api/billing', billingRouter);
app.use('/api/projects', projectRouter);

// ─── 404 Handler ──────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// ─── Global Error Handler ─────────────────────────────────────────────────
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[ERROR]', err.message);
  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined,
  });
});

// ─── Start Server ─────────────────────────────────────────────────────
const server = app.listen(PORT, () => {
  console.log(`\n🩺 PerfDoctor AI Backend running on port ${PORT}`);
  console.log(`   Health: http://localhost:${PORT}/health`);
  console.log(`   Environment: ${process.env.NODE_ENV}`);
  console.log(`   Demo Mode: ${process.env.SUPABASE_SERVICE_ROLE_KEY === process.env.SUPABASE_ANON_KEY ? '✅ ON (no real Supabase)' : '❌ OFF (using Supabase)'}`);
  console.log(`   Gemini AI: ${process.env.GEMINI_API_KEY ? '✅ Configured' : '⚠️  Not configured (rule-based fallback)'}`);
  console.log(`   Redis/Queue: ${process.env.REDIS_URL ? '✅ Configured' : '⚠️  Not configured (inline fallback)'}\n`);

  // ── Start BullMQ Scan Worker ──────────────────────────────────────────
  if (process.env.REDIS_URL) {
    try {
      createScanWorker();
      console.log('✅ [Worker] BullMQ scan worker started (concurrency: 3)');
    } catch (err: any) {
      console.warn('⚠️  [Worker] Failed to start BullMQ worker:', err.message);
      console.warn('   Scans will run inline (no queue) as fallback.');
    }
  } else {
    console.warn('⚠️  [Worker] REDIS_URL not set — scans will run inline (no queue).');
  }
});

// ─── Graceful Shutdown ─────────────────────────────────────────────────
async function gracefulShutdown(signal: string) {
  console.log(`\n[👋${signal}] Graceful shutdown initiated...`);

  // 1. Stop accepting new HTTP connections
  server.close(async () => {
    console.log('[✅] HTTP server closed');

    // 2. Close BullMQ worker (waits for active jobs to finish)
    await closeWorker();
    console.log('[✅] BullMQ worker closed');

    // 3. Close queue + Redis connection
    await closeQueue();
    console.log('[✅] Queue and Redis connection closed');

    console.log('🌟 PerfDoctor shut down cleanly. Goodbye!\n');
    process.exit(0);
  });

  // Force exit after 10 seconds if graceful shutdown hangs
  setTimeout(() => {
    console.error('❌ Graceful shutdown timed out. Forcing exit.');
    process.exit(1);
  }, 10_000);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

export default app;
