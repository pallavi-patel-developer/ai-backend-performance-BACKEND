/**
 * BullMQ Scan Worker
 *
 * This worker processes scan jobs from the 'perfdoctor-scans' queue.
 * It runs in the same process as the Express server (not a separate process),
 * which allows it to share the in-memory SSE emitter map.
 *
 * Job types handled:
 *   - url-scan
 *   - zip-scan
 *   - github-scan
 */
import { Worker } from 'bullmq';
import { ScanJobData } from '../config/queue';
export declare const workerSseEmitters: Map<string, import("express").Response<any, Record<string, any>>>;
export declare const workerDemoScans: Map<string, any>;
export declare const workerDemoReports: Map<string, any>;
export declare const workerDemoIssues: Map<string, any[]>;
export declare function createScanWorker(): Worker<ScanJobData>;
export declare function closeWorker(): Promise<void>;
