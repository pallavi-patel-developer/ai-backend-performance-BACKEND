import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.middleware';
import { scanUrl } from '../../services/scanner/url-scanner.service';
import { analyzeZip } from '../../services/scanner/zip-analyzer.service';
import { fetchAndAnalyzeGithubRepo } from '../../services/scanner/github-fetcher.service';
import { generateAIReport } from '../../services/ai/ai-engine.service';
import { supabaseAdmin, DEMO_MODE } from '../../config/supabase';
import { addScanJob } from '../../config/queue';
import { workerSseEmitters, workerDemoScans, workerDemoReports, workerDemoIssues } from '../../workers/scan.worker';

export const scanRouter = Router();

// ── In-memory store for demo mode ────────────────────────────────────────────
// These stores are managed by the worker and shared via exports.
// scan.routes.ts only uses them for reads (GET endpoints).
interface ScanRecord {
  id: string;
  user_id: string;
  source_type: string;
  source_value: string;
  status: 'running' | 'completed' | 'failed';
  overall_score?: number;
  estimated_improvement?: number;
  avg_latency_ms?: number;
  issues_count?: number;
  critical_count?: number;
  raw_metrics?: any;
  completed_at?: string;
  created_at: string;
  ai_reports?: any[];
  issues?: any[];
}

// Use worker's shared demo stores
const demoScans = workerDemoScans;
const demoReports = workerDemoReports;
const demoIssues = workerDemoIssues;

function makeScanId(): string {
  return `demo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function dbInsertScan(userId: string, sourceType: string, sourceValue: string, projectId?: string): Promise<{ id: string } | null> {
  if (DEMO_MODE) {
    const id = makeScanId();
    const record: ScanRecord = {
      id,
      user_id: userId,
      source_type: sourceType,
      source_value: sourceValue,
      status: 'running',
      created_at: new Date().toISOString(),
      ...(projectId && { project_id: projectId }),
    };
    demoScans.set(id, record);
    return { id };
  }

  const { data, error } = await supabaseAdmin
    .from('scans')
    .insert({
      user_id: userId,
      source_type: sourceType,
      source_value: sourceValue,
      status: 'running',
      ...(projectId && { project_id: projectId }),
    })
    .select()
    .single();

  if (error || !data) return null;
  return data;
}

async function dbUpdateScan(scanId: string, updates: Record<string, any>): Promise<void> {
  if (DEMO_MODE) {
    const existing = demoScans.get(scanId);
    if (existing) demoScans.set(scanId, { ...existing, ...updates } as ScanRecord);
    return;
  }
  await supabaseAdmin.from('scans').update(updates as any).eq('id', scanId);
}

async function dbInsertReport(scanId: string, report: any): Promise<void> {
  if (DEMO_MODE) {
    demoReports.set(scanId, report);
    return;
  }
  await supabaseAdmin.from('ai_reports').insert({ scan_id: scanId, ...report });
}

async function dbInsertIssues(scanId: string, issues: any[]): Promise<void> {
  if (DEMO_MODE) {
    demoIssues.set(scanId, issues);
    return;
  }
  await supabaseAdmin.from('issues').insert(issues.map(i => ({ scan_id: scanId, ...i })));
}

async function dbGetScan(scanId: string, userId: string): Promise<ScanRecord | null> {
  if (DEMO_MODE) {
    const scan = demoScans.get(scanId);
    if (!scan || scan.user_id !== userId) return null;
    return {
      ...scan,
      ai_reports: demoReports.has(scanId) ? [demoReports.get(scanId)] : [],
      issues: demoIssues.get(scanId) || [],
    };
  }

  const { data, error } = await supabaseAdmin
    .from('scans')
    .select('*, issues(*), ai_reports(*)')
    .eq('id', scanId)
    .eq('user_id', userId)
    .single();

  if (error || !data) return null;
  return data;
}

async function dbGetScans(userId: string): Promise<ScanRecord[]> {
  if (DEMO_MODE) {
    return Array.from(demoScans.values())
      .filter(s => s.user_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 20);
  }

  const { data, error } = await supabaseAdmin
    .from('scans')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(20);

  if (error) return [];
  return data || [];
}

// ── Multer configuration for ZIP uploads ──────────────────────────────────
const upload = multer({
  dest: path.join(__dirname, '../../../uploads'),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB max
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/zip' ||
        file.mimetype === 'application/x-zip-compressed' ||
        file.originalname.endsWith('.zip')) {
      cb(null, true);
    } else {
      cb(new Error('Only ZIP files are allowed'));
    }
  },
});

/**
 * POST /api/scan/url
 * Starts a URL-based backend scan
 */
scanRouter.post('/url', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const { url, projectName, projectId } = req.body;

  if (!url || !url.startsWith('http')) {
    res.status(400).json({ error: 'Valid URL (starting with http/https) is required' });
    return;
  }

  const scan = await dbInsertScan(req.user!.id, 'url', url, projectId);
  if (!scan) {
    res.status(500).json({ error: 'Failed to create scan record' });
    return;
  }

  res.json({ scanId: scan.id, message: 'Scan started. Connect to SSE stream for real-time progress.' });

  // Dispatch to BullMQ queue (falls back to direct execution if Redis unavailable)
  try {
    await addScanJob({ type: 'url-scan', scanId: scan.id, userId: req.user!.id, url });
  } catch (queueErr: any) {
    console.warn('[Scan] Queue unavailable, running inline:', queueErr.message);
    runUrlScanInline(scan.id, url, req.user!.id).catch(console.error);
  }
});

/**
 * POST /api/scan/upload
 * Uploads a ZIP file and starts analysis
 */
scanRouter.post('/upload', authMiddleware as any, upload.single('file'), async (req: AuthenticatedRequest, res: Response) => {
  if (!req.file) {
    res.status(400).json({ error: 'ZIP file is required' });
    return;
  }

  const projectId = req.body.projectId;
  const scan = await dbInsertScan(req.user!.id, 'zip', req.file.originalname, projectId);
  if (!scan) {
    res.status(500).json({ error: 'Failed to create scan record' });
    return;
  }

  res.json({ scanId: scan.id, message: 'File uploaded. Analysis in progress.' });

  try {
    await addScanJob({ type: 'zip-scan', scanId: scan.id, userId: req.user!.id, filePath: req.file.path });
  } catch (queueErr: any) {
    console.warn('[Scan] Queue unavailable, running inline:', queueErr.message);
    runZipScanInline(scan.id, req.file.path, req.user!.id).catch(console.error);
  }
});

/**
 * POST /api/scan/github
 * Analyzes a public GitHub repository
 */
scanRouter.post('/github', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const { repoUrl, githubToken, projectId } = req.body;

  if (!repoUrl || !repoUrl.includes('github.com')) {
    res.status(400).json({ error: 'Valid GitHub repository URL is required' });
    return;
  }

  const scan = await dbInsertScan(req.user!.id, 'github', repoUrl, projectId);
  if (!scan) {
    res.status(500).json({ error: 'Failed to create scan record' });
    return;
  }

  res.json({ scanId: scan.id, message: 'Repository cloning started.' });

  try {
    await addScanJob({ type: 'github-scan', scanId: scan.id, userId: req.user!.id, repoUrl, githubToken });
  } catch (queueErr: any) {
    console.warn('[Scan] Queue unavailable, running inline:', queueErr.message);
    runGithubScanInline(scan.id, repoUrl, req.user!.id, githubToken).catch(console.error);
  }
});

/**
 * GET /api/scan/stream/:scanId
 * Server-Sent Events for real-time scan progress
 * Accepts auth token via ?token= query param (EventSource limitation)
 */
scanRouter.get('/stream/:scanId', authMiddleware as any, (req: AuthenticatedRequest, res: Response) => {
  const scanId = String(req.params.scanId);

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.flushHeaders();

  // Register this SSE connection in the shared worker emitter map
  workerSseEmitters.set(scanId, res);

  req.on('close', () => {
    workerSseEmitters.delete(scanId);
  });

  res.write(`data: ${JSON.stringify({ stage: 'connected', pct: 0 })}\n\n`);

  // If scan is already complete in demo mode, send final event immediately
  if (DEMO_MODE) {
    const scan = demoScans.get(scanId);
    if (scan?.status === 'completed') {
      res.write(`data: ${JSON.stringify({ stage: 'complete', pct: 100 })}\n\n`);
    } else if (scan?.status === 'failed') {
      res.write(`data: ${JSON.stringify({ stage: 'failed', pct: -1 })}\n\n`);
    }
  }
});

/**
 * GET /api/scan/:scanId
 * Get scan status and results
 */
scanRouter.get('/:scanId', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const scanId = String(req.params.scanId);

  const data = await dbGetScan(scanId, req.user!.id);
  if (!data) {
    res.status(404).json({ error: 'Scan not found' });
    return;
  }

  res.json(data);
});


/**
 * GET /api/scan
 * Get all scans for current user
 */
scanRouter.get('/', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const scans = await dbGetScans(req.user!.id);
  res.json(scans);
});

// ─── SSE Progress Map (Legacy — now delegated to workerSseEmitters) ───────────
// Keeping this for backward compatibility but it's no longer the primary emitter.
const scanProgressEmitters = workerSseEmitters;

function emitProgress(scanId: string, stage: string, pct: number) {
  const emitter = workerSseEmitters.get(scanId);
  if (emitter) {
    emitter.write(`data: ${JSON.stringify({ stage, pct, timestamp: Date.now() })}\n\n`);
  }
}

// ─── Inline Fallback Runners (used when Redis/BullMQ is unavailable) ──────────
// These are direct async runners — same logic as the worker but without queuing.

async function runUrlScanInline(scanId: string, url: string, userId: string) {
  try {
    const metrics = await scanUrl(url, (stage, pct) => emitProgress(scanId, stage, pct));

    // Generate AI report
    emitProgress(scanId, 'generating_ai_report', 85);
    const aiReport = await generateAIReport(metrics, metrics.detectedStack, 'url');

    // Generate and insert structured issues for URL scans
    const urlIssues: any[] = [];
    if (!metrics.isReachable) {
      urlIssues.push({
        title: 'Backend Service Unreachable',
        description: `The service at ${url} is currently not responding. Please check your deployment logs, host status, and network firewalls.`,
        category: 'architecture',
        severity: 'critical',
        estimated_improvement_pct: 80,
      });
    } else {
      const s = metrics.security;
      if (!s.hasHttps) {
        urlIssues.push({
          title: 'Missing HTTPS Encryption',
          description: 'The endpoint is using HTTP instead of secure HTTPS. Traffic is unencrypted and vulnerable to MITM attacks.',
          category: 'security',
          severity: 'critical',
          estimated_improvement_pct: 10,
        });
      }
      if (!s.hasCSP) {
        urlIssues.push({
          title: 'Missing Content Security Policy (CSP)',
          description: 'Content-Security-Policy header is missing, exposing users to cross-site scripting (XSS) and data injection vulnerabilities.',
          category: 'security',
          severity: 'high',
          estimated_improvement_pct: 5,
        });
      }
      if (!s.hasHSTS) {
        urlIssues.push({
          title: 'Missing HSTS Protection',
          description: 'HTTP Strict Transport Security (HSTS) header is missing, allowing connection downgrade attacks.',
          category: 'security',
          severity: 'medium',
          estimated_improvement_pct: 5,
        });
      }
      if (s.hasCORSWildcard) {
        urlIssues.push({
          title: 'Wildcard CORS Configuration',
          description: 'Access-Control-Allow-Origin is set to "*", allowing unauthenticated origin domain requests. Limit to allowed domain origins.',
          category: 'security',
          severity: 'medium',
          estimated_improvement_pct: 5,
        });
      }
      if (!s.hasRateLimit) {
        urlIssues.push({
          title: 'Missing API Rate Limiting',
          description: 'No rate limiting headers detected. Implement a rate limiter to protect against denial-of-service and brute force abuse.',
          category: 'security',
          severity: 'high',
          estimated_improvement_pct: 10,
        });
      }

      // Detect slow endpoints from latencies
      if (metrics.latencies.length > 0) {
        const slowEndpoints = metrics.latencies.filter(l => l.avg > 800);
        for (const slow of slowEndpoints) {
          urlIssues.push({
            title: `Slow Endpoint Response: ${slow.endpoint}`,
            description: `The endpoint ${slow.method} ${slow.endpoint} took an average of ${slow.avg}ms to respond, exceeding the recommended 800ms threshold.`,
            category: 'api',
            severity: slow.avg > 2000 ? 'high' : 'medium',
            estimated_improvement_pct: Math.min(50, Math.round((slow.avg - 200) / 20)),
          });
        }
      }
    }

    if (urlIssues.length > 0) {
      await dbInsertIssues(scanId, urlIssues);
    }

    await dbUpdateScan(scanId, {
      status: 'completed',
      overall_score: aiReport.overallScore,
      issues_count: urlIssues.length,
      critical_count: urlIssues.filter(i => i.severity === 'critical').length,
      estimated_improvement: aiReport.estimatedTotalImprovement,
      avg_latency_ms: metrics.latencies[0]?.avg || 0,
      raw_metrics: metrics as any,
      completed_at: new Date().toISOString(),
    });

    await dbInsertReport(scanId, {
      executive_summary: aiReport.executiveSummary,
      detailed_analysis: aiReport.detailedAnalysis,
      priority_actions: aiReport.priorityActions as any,
      code_fixes: aiReport.codeFixes as any,
      estimated_total_improvement: aiReport.estimatedTotalImprovement,
    });

    emitProgress(scanId, 'complete', 100);
  } catch (err: any) {
    await dbUpdateScan(scanId, { status: 'failed' });
    emitProgress(scanId, 'failed', -1);
    console.error('[Scan Error]', err.message);
  }
}

async function runZipScanInline(scanId: string, filePath: string, userId: string) {
  try {
    const result = await analyzeZip(filePath, (stage, pct) => emitProgress(scanId, stage, pct));

    emitProgress(scanId, 'generating_ai_report', 85);
    const aiReport = await generateAIReport(result, result.detectedStack, 'zip');

    // Save issues
    if (result.issues.length > 0) {
      await dbInsertIssues(scanId, result.issues.slice(0, 50).map(issue => ({
        title: issue.title,
        description: issue.description,
        category: issue.category,
        severity: issue.severity,
        file_path: issue.filePath,
        line_number: issue.lineNumber,
        code_snippet: issue.codeSnippet,
        ai_fix: '',
        estimated_improvement_pct: issue.estimatedImprovementPct,
      })));
    }

    await dbUpdateScan(scanId, {
      status: 'completed',
      overall_score: aiReport.overallScore,
      issues_count: result.issues.length,
      critical_count: result.issues.filter(i => i.severity === 'critical').length,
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
    });

    // Cleanup uploaded file
    try { fs.unlinkSync(filePath); } catch { /* ignore */ }

    emitProgress(scanId, 'complete', 100);
  } catch (err: any) {
    await dbUpdateScan(scanId, { status: 'failed' });
    emitProgress(scanId, 'failed', -1);
    console.error('[Zip Scan Error]', err.message);
  }
}

async function runGithubScanInline(scanId: string, repoUrl: string, userId: string, githubToken?: string) {
  try {
    const result = await fetchAndAnalyzeGithubRepo(repoUrl, githubToken, (stage, pct) =>
      emitProgress(scanId, stage, pct)
    );

    emitProgress(scanId, 'generating_ai_report', 88);
    const aiReport = await generateAIReport(result, result.detectedStack, 'github');

    if (result.issues.length > 0) {
      await dbInsertIssues(scanId, result.issues.slice(0, 50).map(issue => ({
        title: issue.title,
        description: issue.description,
        category: issue.category,
        severity: issue.severity,
        file_path: issue.filePath,
        line_number: issue.lineNumber,
        code_snippet: issue.codeSnippet,
        estimated_improvement_pct: issue.estimatedImprovementPct,
      })));
    }

    await dbUpdateScan(scanId, {
      status: 'completed',
      overall_score: aiReport.overallScore,
      issues_count: result.issues.length,
      critical_count: result.issues.filter(i => i.severity === 'critical').length,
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
    });

    emitProgress(scanId, 'complete', 100);
  } catch (err: any) {
    await dbUpdateScan(scanId, { status: 'failed' });
    emitProgress(scanId, 'failed', -1);
    console.error('[GitHub Scan Error]', err.message);
  }
}
