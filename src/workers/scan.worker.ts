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

import { Worker, Job } from 'bullmq';
import fs from 'fs';
import { getConnectionOptions, SCAN_QUEUE_NAME, ScanJobData, UrlScanJobData, ZipScanJobData, GithubScanJobData } from '../config/queue';
import { scanUrl } from '../services/scanner/url-scanner.service';
import { analyzeZip, DetectedIssue } from '../services/scanner/zip-analyzer.service';
import { fetchAndAnalyzeGithubRepo } from '../services/scanner/github-fetcher.service';
import { generateAIReport } from '../services/ai/ai-engine.service';
import { supabaseAdmin, DEMO_MODE } from '../config/supabase';
import { findPreviousScan, generateScanTrend } from '../services/analytics/trend-comparison.service';

// ─── Shared SSE Emitter Map ───────────────────────────────────────────────────
export const workerSseEmitters = new Map<string, import('express').Response>();

function emitProgress(scanId: string, stage: string, pct: number) {
  const emitter = workerSseEmitters.get(scanId);
  if (emitter) {
    emitter.write(`data: ${JSON.stringify({ stage, pct, timestamp: Date.now() })}\n\n`);
    if (pct === 100 || pct === -1) {
      workerSseEmitters.delete(scanId); // Cleanup after terminal event
    }
  }
}

// ─── Database Helpers ─────────────────────────────────────────────────────────

export const workerDemoScans = new Map<string, any>();
export const workerDemoReports = new Map<string, any>();
export const workerDemoIssues = new Map<string, any[]>();

async function dbUpdateScan(scanId: string, updates: Record<string, any>): Promise<void> {
  if (DEMO_MODE) {
    const existing = workerDemoScans.get(scanId);
    if (existing) workerDemoScans.set(scanId, { ...existing, ...updates });
    return;
  }
  await supabaseAdmin.from('scans').update(updates as any).eq('id', scanId);
}

async function dbInsertReport(scanId: string, report: any): Promise<void> {
  if (DEMO_MODE) {
    workerDemoReports.set(scanId, report);
    return;
  }
  await supabaseAdmin.from('ai_reports').insert({ scan_id: scanId, ...report });
}

async function dbInsertIssues(scanId: string, issues: any[]): Promise<void> {
  if (DEMO_MODE) {
    workerDemoIssues.set(scanId, issues);
    return;
  }
  await supabaseAdmin.from('issues').insert(issues.map(i => ({ scan_id: scanId, ...i })));
}

// ─── Job Processors ───────────────────────────────────────────────────────────

async function processUrlScan(job: Job<UrlScanJobData>) {
  const { scanId, url, userId } = job.data;

  try {
    const metrics = await scanUrl(url, (stage, pct) => {
      emitProgress(scanId, stage, pct);
      job.updateProgress(Math.min(pct, 80)).catch(() => {});
    });

    const previousScan = await findPreviousScan(userId, 'url', url, scanId);

    emitProgress(scanId, 'generating_ai_report', 85);
    await job.updateProgress(85);

    const aiReport = await generateAIReport(metrics, metrics.detectedStack, 'url', url, previousScan || undefined);

    const urlIssues: any[] = [];
    if (!metrics.isReachable) {
      urlIssues.push({ title: 'Backend Service Unreachable', description: `The service at ${url} is currently not responding. All health checks failed.`, category: 'architecture', severity: 'critical', estimated_improvement_pct: 80 });
    } else {
      const s = metrics.security;
      // Security header issues — all derived from real HTTP response headers
      if (!s.hasHttps) urlIssues.push({
        title: 'Missing HTTPS Encryption',
        description: `The endpoint ${url} is served over HTTP (not HTTPS). All traffic including credentials and tokens is transmitted in plaintext and vulnerable to MITM attacks.`,
        category: 'security', severity: 'critical', estimated_improvement_pct: 10,
      });
      if (!s.hasCSP) urlIssues.push({
        title: 'Missing Content Security Policy (CSP)',
        description: `No Content-Security-Policy header was found in the response from ${url}. CSP prevents XSS attacks by restricting which resources browsers can load.`,
        category: 'security', severity: 'high', estimated_improvement_pct: 5,
      });
      if (!s.hasHSTS) urlIssues.push({
        title: 'Missing HSTS Protection',
        description: `No Strict-Transport-Security header detected at ${url}. Without HSTS, browsers may still connect via HTTP on first visit, exposing the initial request.`,
        category: 'security', severity: 'medium', estimated_improvement_pct: 5,
      });
      if (s.hasCORSWildcard) urlIssues.push({
        title: 'Wildcard CORS Configuration',
        description: `Access-Control-Allow-Origin: * detected on ${url}. This permits any origin to make cross-origin requests to your API, enabling CSRF and data theft.`,
        category: 'security', severity: 'medium', estimated_improvement_pct: 5,
      });
      if (!s.hasRateLimit) urlIssues.push({
        title: 'Missing API Rate Limiting',
        description: `No rate-limit headers (X-RateLimit-Limit, RateLimit-Limit) detected on responses from ${url}. The API has no measurable protection against brute-force or DoS attacks.`,
        category: 'security', severity: 'high', estimated_improvement_pct: 10,
      });
      if ((s as any).serverInfoLeaked) urlIssues.push({
        title: 'Server Technology Fingerprinting',
        description: `Server or X-Powered-By headers on ${url} expose your technology stack to attackers, making targeted exploits easier.`,
        category: 'security', severity: 'medium', estimated_improvement_pct: 2,
      });

      // Latency issues — derived from actual measured response times
      const slowEndpoints = metrics.latencies.filter((l: any) => l.avg > 800);
      for (const ep of slowEndpoints.slice(0, 5)) {
        urlIssues.push({
          title: `Slow Endpoint Response: ${ep.endpoint.replace(url, '')}`,
          description: `Measured response times for ${ep.endpoint}: avg ${ep.avg}ms, p95 ${ep.p95}ms, p99 ${ep.p99}ms. HTTP ${ep.statusCode}. Average exceeds the 800ms threshold — users experience perceptible delay.`,
          category: 'api',
          severity: ep.avg > 2000 ? 'critical' : ep.avg > 1500 ? 'high' : 'medium',
          estimated_improvement_pct: 30,
        });
      }

      // Availability issues — based on actual HTTP status codes
      const failingEndpoints = metrics.latencies.filter((l: any) => l.statusCode >= 500 || l.error);
      for (const ep of failingEndpoints.slice(0, 3)) {
        urlIssues.push({
          title: `Endpoint Returning Server Error: ${ep.endpoint.replace(url, '')}`,
          description: `${ep.endpoint} returned HTTP ${ep.statusCode}${ep.error ? ` with error: ${ep.error}` : ''}. Server errors indicate runtime exceptions or configuration problems.`,
          category: 'api',
          severity: 'critical',
          estimated_improvement_pct: 50,
        });
      }
    }

    if (urlIssues.length > 0) {
      await dbInsertIssues(scanId, urlIssues.map(i => ({
        ...i,
        ai_fix: aiReport.codeFixes?.find((f: any) => f.issueTitle === i.title)?.after || null,
      })));
    }

    if (previousScan) {
      await generateScanTrend({
        currentScanId: scanId,
        previousScanId: previousScan.id,
        previousScore: previousScan.score,
        currentScore: aiReport.overallScore,
        currentIssues: urlIssues,
        previousIssues: previousScan.issues,
      });
    }

    await dbUpdateScan(scanId, {
      status: 'completed',
      overall_score: aiReport.overallScore,
      issues_count: urlIssues.length,
      critical_count: urlIssues.filter(i => i.severity === 'critical').length,
      estimated_improvement: aiReport.estimatedTotalImprovement,
      avg_latency_ms: metrics.responseTime || 0,
      raw_metrics: metrics as any,
      completed_at: new Date().toISOString(),
    });

    await dbInsertReport(scanId, {
      executive_summary: aiReport.executiveSummary,
      detailed_analysis: aiReport.detailedAnalysis,
      priority_actions: aiReport.priorityActions as any,
      code_fixes: aiReport.codeFixes as any,
      estimated_total_improvement: aiReport.estimatedTotalImprovement,
      architecture_recommendations: aiReport.architectureRecommendations as any,
    });

    await job.updateProgress(100);
    emitProgress(scanId, 'complete', 100);
    console.log(`[Worker] ✅ URL scan ${scanId} completed`);
  } catch (err: any) {
    await dbUpdateScan(scanId, { status: 'failed' });
    emitProgress(scanId, 'failed', -1);
    console.error(`[Worker] ❌ URL scan ${scanId} failed:`, err.message);
    throw err;
  }
}

async function processZipScan(job: Job<ZipScanJobData>) {
  const { scanId, filePath, userId } = job.data;

  try {
    const result = await analyzeZip(filePath, (stage, pct) => {
      emitProgress(scanId, stage, pct);
      job.updateProgress(Math.min(pct, 80)).catch(() => {});
    });

    const { data: currentScan } = await supabaseAdmin.from('scans').select('source_value').eq('id', scanId).single();
    const sourceValue = currentScan?.source_value || 'zip-upload';
    const previousScan = await findPreviousScan(userId, 'zip', sourceValue, scanId);

    emitProgress(scanId, 'generating_ai_report', 85);
    await job.updateProgress(85);

    const aiReport = await generateAIReport(result, result.detectedStack, 'zip', undefined, previousScan || undefined);

    if (result.issues.length > 0) {
      await dbInsertIssues(scanId, result.issues.slice(0, 50).map((issue: DetectedIssue) => ({
        title: issue.title,
        description: issue.description,
        category: issue.category,
        severity: issue.severity,
        file_path: issue.filePath,
        line_number: issue.lineNumber,
        code_snippet: issue.codeSnippet,
        ai_fix: aiReport.codeFixes?.find((f: any) => f.issueTitle === issue.title)?.after || null,
        estimated_improvement_pct: issue.estimatedImprovementPct,
      })));
    }

    if (previousScan) {
      await generateScanTrend({
        currentScanId: scanId,
        previousScanId: previousScan.id,
        previousScore: previousScan.score,
        currentScore: aiReport.overallScore,
        currentIssues: result.issues,
        previousIssues: previousScan.issues,
      });
    }

    await dbUpdateScan(scanId, {
      status: 'completed',
      overall_score: aiReport.overallScore,
      issues_count: result.issues.length,
      critical_count: result.issues.filter((i: DetectedIssue) => i.severity === 'critical').length,
      estimated_improvement: aiReport.estimatedTotalImprovement,
      raw_metrics: result as any,
      completed_at: new Date().toISOString(),
    });

    await dbInsertReport(scanId, {
      executive_summary: aiReport.executiveSummary,
      detailed_analysis: aiReport.detailedAnalysis,
      priority_actions: aiReport.priorityActions as any,
      code_fixes: aiReport.codeFixes as any,
      estimated_total_improvement: aiReport.estimatedTotalImprovement,
      architecture_recommendations: aiReport.architectureRecommendations as any,
    });

    try { fs.unlinkSync(filePath); } catch { /* ignore */ }

    await job.updateProgress(100);
    emitProgress(scanId, 'complete', 100);
    console.log(`[Worker] ✅ ZIP scan ${scanId} completed`);
  } catch (err: any) {
    await dbUpdateScan(scanId, { status: 'failed' });
    emitProgress(scanId, 'failed', -1);
    console.error(`[Worker] ❌ ZIP scan ${scanId} failed:`, err.message);
    throw err;
  }
}

async function processGithubScan(job: Job<GithubScanJobData>) {
  const { scanId, repoUrl, githubToken, userId } = job.data;

  try {
    const result = await fetchAndAnalyzeGithubRepo(repoUrl, githubToken, (stage, pct) => {
      emitProgress(scanId, stage, pct);
      job.updateProgress(Math.min(pct, 80)).catch(() => {});
    });

    const previousScan = await findPreviousScan(userId, 'github', repoUrl, scanId);

    emitProgress(scanId, 'generating_ai_report', 85);
    await job.updateProgress(85);

    const aiReport = await generateAIReport(result, result.detectedStack, 'github', repoUrl, previousScan || undefined);

    if (result.issues.length > 0) {
      await dbInsertIssues(scanId, result.issues.slice(0, 50).map((issue: DetectedIssue) => ({
        title: issue.title,
        description: issue.description,
        category: issue.category,
        severity: issue.severity,
        file_path: issue.filePath,
        line_number: issue.lineNumber,
        code_snippet: issue.codeSnippet,
        ai_fix: aiReport.codeFixes?.find((f: any) => f.issueTitle === issue.title)?.after || null,
        estimated_improvement_pct: issue.estimatedImprovementPct,
      })));
    }

    if (previousScan) {
      await generateScanTrend({
        currentScanId: scanId,
        previousScanId: previousScan.id,
        previousScore: previousScan.score,
        currentScore: aiReport.overallScore,
        currentIssues: result.issues,
        previousIssues: previousScan.issues,
      });
    }

    await dbUpdateScan(scanId, {
      status: 'completed',
      overall_score: aiReport.overallScore,
      issues_count: result.issues.length,
      critical_count: result.issues.filter((i: DetectedIssue) => i.severity === 'critical').length,
      estimated_improvement: aiReport.estimatedTotalImprovement,
      raw_metrics: result as any,
      completed_at: new Date().toISOString(),
    });

    await dbInsertReport(scanId, {
      executive_summary: aiReport.executiveSummary,
      detailed_analysis: aiReport.detailedAnalysis,
      priority_actions: aiReport.priorityActions as any,
      code_fixes: aiReport.codeFixes as any,
      estimated_total_improvement: aiReport.estimatedTotalImprovement,
      architecture_recommendations: aiReport.architectureRecommendations as any,
    });

    await job.updateProgress(100);
    emitProgress(scanId, 'complete', 100);
    console.log(`[Worker] ✅ GitHub scan ${scanId} completed`);
  } catch (err: any) {
    await dbUpdateScan(scanId, { status: 'failed' });
    emitProgress(scanId, 'failed', -1);
    console.error(`[Worker] ❌ GitHub scan ${scanId} failed:`, err.message);
    throw err;
  }
}

// ─── Worker Factory ───────────────────────────────────────────────────────────

let _worker: Worker<ScanJobData> | null = null;

export function createScanWorker(): Worker<ScanJobData> {
  if (_worker) return _worker;

  _worker = new Worker<ScanJobData>(
    SCAN_QUEUE_NAME,
    async (job: Job<ScanJobData>) => {
      console.log(`[Worker] Processing job ${job.id} (type: ${job.data.type})`);
      switch (job.data.type) {
        case 'url-scan': return processUrlScan(job as Job<UrlScanJobData>);
        case 'zip-scan': return processZipScan(job as Job<ZipScanJobData>);
        case 'github-scan': return processGithubScan(job as Job<GithubScanJobData>);
        default: throw new Error(`Unknown job type: ${(job.data as any).type}`);
      }
    },
    {
      connection: getConnectionOptions(),
      concurrency: 3,
      limiter: { max: 10, duration: 30000 },
    }
  );

  _worker.on('completed', (job) => console.log(`[Worker] Job ${job.id} completed successfully`));
  _worker.on('failed', (job, err) => console.error(`[Worker] Job ${job?.id} failed:`, err.message));
  _worker.on('error', (err) => console.error('[Worker] Worker error:', err.message));

  console.log('✅ [Worker] Scan worker started');
  return _worker;
}

export async function closeWorker(): Promise<void> {
  if (_worker) {
    await _worker.close();
    _worker = null;
    console.log('[Worker] Closed cleanly');
  }
}
