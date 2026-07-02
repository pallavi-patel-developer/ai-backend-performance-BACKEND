"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SCAN_QUEUE_NAME = void 0;
exports.getConnectionOptions = getConnectionOptions;
exports.getScanQueue = getScanQueue;
exports.getScanQueueEvents = getScanQueueEvents;
exports.addScanJob = addScanJob;
exports.closeQueue = closeQueue;
const bullmq_1 = require("bullmq");
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
// ─── BullMQ Connection Options ──────────────────────────────────────────────────
// BullMQ bundles its own ioredis internally. We pass connection options as a
// plain object (URL-based) to avoid type conflicts with the top-level ioredis.
function getConnectionOptions() {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl)
        throw new Error('REDIS_URL environment variable is not set');
    // Parse URL into host/port/password for BullMQ compatibility
    const url = new URL(redisUrl);
    return {
        host: url.hostname,
        port: parseInt(url.port || '6379', 10),
        password: url.password || url.username || undefined,
        username: url.username && url.username !== 'default' ? url.username : undefined,
        tls: redisUrl.startsWith('rediss://') ? {} : undefined,
        enableReadyCheck: false,
        maxRetriesPerRequest: null,
    };
}
// ─── Queue Name ────────────────────────────────────────────────────────────────
exports.SCAN_QUEUE_NAME = 'perfdoctor-scans';
// ─── Queue Instance (singleton) ───────────────────────────────────────────────
let _scanQueue = null;
function getScanQueue() {
    if (!_scanQueue) {
        _scanQueue = new bullmq_1.Queue(exports.SCAN_QUEUE_NAME, {
            connection: getConnectionOptions(),
            defaultJobOptions: {
                attempts: 2, // Retry once on failure
                backoff: {
                    type: 'exponential',
                    delay: 5000, // 5 seconds initial delay
                },
                removeOnComplete: {
                    age: 3600, // Keep completed jobs for 1 hour
                    count: 100, // Keep last 100 completed jobs
                },
                removeOnFail: {
                    age: 86400, // Keep failed jobs for 24 hours
                },
            },
        });
    }
    return _scanQueue;
}
// ─── Queue Events (for SSE progress relay) ────────────────────────────────────
let _scanQueueEvents = null;
function getScanQueueEvents() {
    if (!_scanQueueEvents) {
        _scanQueueEvents = new bullmq_1.QueueEvents(exports.SCAN_QUEUE_NAME, {
            connection: getConnectionOptions(),
        });
    }
    return _scanQueueEvents;
}
// ─── Add Job Helper ───────────────────────────────────────────────────────────
async function addScanJob(data) {
    const queue = getScanQueue();
    const job = await queue.add(data.type, data, {
        jobId: `${data.type}-${data.scanId}`, // Deterministic job ID
    });
    console.log(`[Queue] Added job ${job.id} for scan ${data.scanId}`);
    return job;
}
// ─── Graceful Shutdown ────────────────────────────────────────────────────────
async function closeQueue() {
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
