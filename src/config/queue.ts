import { Queue, Worker, QueueEvents, Job } from 'bullmq';
import dotenv from 'dotenv';

dotenv.config();

// ─── BullMQ Connection Options ──────────────────────────────────────────────────
// BullMQ bundles its own ioredis internally. We pass connection options as a
// plain object (URL-based) to avoid type conflicts with the top-level ioredis.
export function getConnectionOptions() {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) throw new Error('REDIS_URL environment variable is not set');

  // Parse URL into host/port/password for BullMQ compatibility
  const url = new URL(redisUrl);
  return {
    host: url.hostname,
    port: parseInt(url.port || '6379', 10),
    password: url.password || url.username || undefined,
    username: url.username && url.username !== 'default' ? url.username : undefined,
    tls: redisUrl.startsWith('rediss://') ? {} as any : undefined,
    enableReadyCheck: false,
    maxRetriesPerRequest: null as any,
  };
}

// ─── Queue Name ────────────────────────────────────────────────────────────────
export const SCAN_QUEUE_NAME = 'perfdoctor-scans';

// ─── Scan Job Data Types ───────────────────────────────────────────────────────
export interface UrlScanJobData {
  type: 'url-scan';
  scanId: string;
  userId: string;
  url: string;
}

export interface ZipScanJobData {
  type: 'zip-scan';
  scanId: string;
  userId: string;
  filePath: string;
}

export interface GithubScanJobData {
  type: 'github-scan';
  scanId: string;
  userId: string;
  repoUrl: string;
  githubToken?: string;
}

export type ScanJobData = UrlScanJobData | ZipScanJobData | GithubScanJobData;

// ─── Queue Instance (singleton) ───────────────────────────────────────────────
let _scanQueue: Queue<ScanJobData> | null = null;

export function getScanQueue(): Queue<ScanJobData> {
  if (!_scanQueue) {
    _scanQueue = new Queue<ScanJobData>(SCAN_QUEUE_NAME, {
      connection: getConnectionOptions(),
      defaultJobOptions: {
        attempts: 2,               // Retry once on failure
        backoff: {
          type: 'exponential',
          delay: 5000,             // 5 seconds initial delay
        },
        removeOnComplete: {
          age: 3600,               // Keep completed jobs for 1 hour
          count: 100,              // Keep last 100 completed jobs
        },
        removeOnFail: {
          age: 86400,              // Keep failed jobs for 24 hours
        },
      },
    });
  }
  return _scanQueue;
}

// ─── Queue Events (for SSE progress relay) ────────────────────────────────────
let _scanQueueEvents: QueueEvents | null = null;

export function getScanQueueEvents(): QueueEvents {
  if (!_scanQueueEvents) {
    _scanQueueEvents = new QueueEvents(SCAN_QUEUE_NAME, {
      connection: getConnectionOptions(),
    });
  }
  return _scanQueueEvents;
}

// ─── Add Job Helper ───────────────────────────────────────────────────────────
export async function addScanJob(data: ScanJobData): Promise<Job<ScanJobData>> {
  const queue = getScanQueue();
  const job = await queue.add(data.type, data, {
    jobId: `${data.type}-${data.scanId}`, // Deterministic job ID
  });
  console.log(`[Queue] Added job ${job.id} for scan ${data.scanId}`);
  return job;
}

// ─── Graceful Shutdown ────────────────────────────────────────────────────────
export async function closeQueue(): Promise<void> {
  if (_scanQueue) {
    await _scanQueue.close();
    _scanQueue = null;
  }
  if (_scanQueueEvents) {
    await _scanQueueEvents.close();
    _scanQueueEvents = null;
  }
  console.log('[Queue] Closed cleanly');
}
