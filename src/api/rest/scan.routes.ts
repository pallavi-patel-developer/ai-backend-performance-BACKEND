import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.middleware';
import { scanUrl } from '../../services/scanner/url-scanner.service';
import { analyzeZip, DetectedIssue } from '../../services/scanner/zip-analyzer.service';
import { fetchAndAnalyzeGithubRepo } from '../../services/scanner/github-fetcher.service';
import { generateAIReport } from '../../services/ai/ai-engine.service';
import { calculatePerformanceScore } from '../../services/scoring/performance-score.service';
import { supabaseAdmin } from '../../config/supabase';

export const scanRouter = Router();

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

  // Create scan record in DB
  const { data: scan, error } = await supabaseAdmin
    .from('scans')
    .insert({
      user_id: req.user!.id,
      project_id: projectId || null,
      source_type: 'url',
      source_value: url,
      status: 'running',
    })
    .select()
    .single();

  if (error) {
    res.status(500).json({ error: 'Failed to create scan record' });
    return;
  }

  res.json({ scanId: scan.id, message: 'Scan started. Connect to SSE stream for real-time progress.' });

  // Run scan in background
  runUrlScan(scan.id, url, req.user!.id).catch(console.error);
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

  const { data: scan, error } = await supabaseAdmin
    .from('scans')
    .insert({
      user_id: req.user!.id,
      project_id: projectId || null,
      source_type: 'zip',
      source_value: req.file.originalname,
      status: 'running',
    })
    .select()
    .single();

  if (error) {
    res.status(500).json({ error: 'Failed to create scan record' });
    return;
  }

  res.json({ scanId: scan.id, message: 'File uploaded. Analysis in progress.' });

  runZipScan(scan.id, req.file.path, req.user!.id).catch(console.error);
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

  const { data: scan, error } = await supabaseAdmin
    .from('scans')
    .insert({
      user_id: req.user!.id,
      project_id: projectId || null,
      source_type: 'github',
      source_value: repoUrl,
      status: 'running',
    })
    .select()
    .single();

  if (error) {
    res.status(500).json({ error: 'Failed to create scan record' });
    return;
  }

  res.json({ scanId: scan.id, message: 'Repository cloning started.' });

  runGithubScan(scan.id, repoUrl, req.user!.id, githubToken).catch(console.error);
});

/**
 * GET /api/scan/stream/:scanId
 * Server-Sent Events for real-time scan progress
 */
scanRouter.get('/stream/:scanId', authMiddleware as any, (req: AuthenticatedRequest, res: Response) => {
  const scanId = String(req.params.scanId);

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  // Store SSE connection
  scanProgressEmitters.set(scanId, res);

  req.on('close', () => {
    scanProgressEmitters.delete(scanId);
  });

  // Send initial connected event
  res.write(`data: ${JSON.stringify({ stage: 'connected', pct: 0 })}\n\n`);
});

/**
 * GET /api/scan/:scanId
 * Get scan status and results
 */
scanRouter.get('/:scanId', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const { scanId } = req.params;

  const { data, error } = await supabaseAdmin
    .from('scans')
    .select('*, issues(*), ai_reports(*)')
    .eq('id', scanId)
    .eq('user_id', req.user!.id)
    .single();

  if (error || !data) {
    res.status(404).json({ error: 'Scan not found' });
    return;
  }

  res.json(data);
});

/**
 * GET /api/scan/project/:projectId
 * Get all scans for a specific project
 */
scanRouter.get('/project/:projectId', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const { projectId } = req.params;

  const { data, error } = await supabaseAdmin
    .from('scans')
    .select('*')
    .eq('project_id', projectId)
    .eq('user_id', req.user!.id)
    .order('created_at', { ascending: false });

  if (error) {
    res.status(500).json({ error: 'Failed to fetch project scans' });
    return;
  }

  res.json(data);
});

/**
 * GET /api/scan
 * Get all scans for current user
 */
scanRouter.get('/', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const { data, error } = await supabaseAdmin
    .from('scans')
    .select('*')
    .eq('user_id', req.user!.id)
    .order('created_at', { ascending: false })
    .limit(20);

  if (error) {
    res.status(500).json({ error: 'Failed to fetch scans' });
    return;
  }

  res.json(data);
});

// ─── SSE Progress Map ─────────────────────────────────────────────────────
const scanProgressEmitters = new Map<string, Response>();

function emitProgress(scanId: string, stage: string, pct: number) {
  const emitter = scanProgressEmitters.get(scanId);
  if (emitter) {
    emitter.write(`data: ${JSON.stringify({ stage, pct, timestamp: Date.now() })}\n\n`);
  }
}

// ─── Background Scan Runners ──────────────────────────────────────────────

async function runUrlScan(scanId: string, url: string, userId: string) {
  try {
    const metrics = await scanUrl(url, (stage, pct) => emitProgress(scanId, stage, pct));

    emitProgress(scanId, 'generating_ai_report', 85);
    const aiReport = await generateAIReport(metrics, metrics.detectedStack, 'url');

    // ── Deterministic score — NEVER from AI ────────────────────
    const scoreResult = calculatePerformanceScore({
      issues: [],
      security: metrics.security,
      latencies: metrics.latencies,
    });

    const urlIssues: any[] = [];
    const s = metrics.security;
    if (!metrics.isReachable) {
      urlIssues.push({ title: 'Backend Service Unreachable', description: `The service at ${url} is currently not responding.`, category: 'architecture', severity: 'critical', estimated_improvement_pct: 80 });
    } else {
      if (!s.hasHttps) urlIssues.push({ title: 'Missing HTTPS Encryption', description: 'Serving over HTTP. All traffic is unencrypted and vulnerable to interception.', category: 'security', severity: 'critical', estimated_improvement_pct: 10 });
      if (!s.hasCSP) urlIssues.push({ title: 'Missing Content Security Policy (CSP)', description: 'No Content-Security-Policy header detected. This allows XSS attacks.', category: 'security', severity: 'high', estimated_improvement_pct: 5 });
      if (!s.hasHSTS) urlIssues.push({ title: 'Missing HSTS Protection', description: 'No Strict-Transport-Security header. Browsers may connect over HTTP on first visit.', category: 'security', severity: 'medium', estimated_improvement_pct: 5 });
      if (s.hasCORSWildcard) urlIssues.push({ title: 'Wildcard CORS Configuration', description: 'Access-Control-Allow-Origin: * permits any website to make cross-origin requests to your API.', category: 'security', severity: 'medium', estimated_improvement_pct: 5 });
      if (!s.hasRateLimit) urlIssues.push({ title: 'Missing API Rate Limiting', description: 'No X-RateLimit or RateLimit headers detected. The API is vulnerable to brute force and denial-of-service attacks.', category: 'security', severity: 'high', estimated_improvement_pct: 10 });
    }

    // Enrich latency issues with real measured values
    const slowEndpoints = metrics.latencies.filter(l => l.avg > 800);
    for (const ep of slowEndpoints.slice(0, 3)) {
      urlIssues.push({
        title: `Slow Endpoint: ${ep.endpoint}`,
        description: `Measured avg response time ${ep.avg}ms (p95: ${ep.p95}ms, p99: ${ep.p99}ms) — exceeds 800ms threshold. HTTP status: ${ep.statusCode}.`,
        category: 'api',
        severity: ep.avg > 2000 ? 'critical' : ep.avg > 1500 ? 'high' : 'medium',
        estimated_improvement_pct: 30,
      });
    }

    if (urlIssues.length > 0) {
      await supabaseAdmin.from('issues').insert(urlIssues.map(i => ({
        scan_id: scanId,
        ...i,
        ai_fix: aiReport.codeFixes?.find((f: any) => f.issueTitle === i.title)?.after || null,
      })));
    }

    await supabaseAdmin.from('scans').update({
      status: 'completed',
      overall_score: scoreResult.score,  // deterministic — never from AI
      issues_count: urlIssues.length,
      critical_count: urlIssues.filter(i => i.severity === 'critical').length,
      estimated_improvement: aiReport.estimatedTotalImprovement,
      avg_latency_ms: metrics.responseTime || 0,
      raw_metrics: metrics as any,
      completed_at: new Date().toISOString(),
    }).eq('id', scanId);

    await supabaseAdmin.from('ai_reports').insert({
      scan_id: scanId,
      executive_summary: aiReport.executiveSummary,
      detailed_analysis: aiReport.detailedAnalysis,
      priority_actions: aiReport.priorityActions as any,
      code_fixes: aiReport.codeFixes as any,
      estimated_total_improvement: aiReport.estimatedTotalImprovement,
      architecture_recommendations: aiReport.architectureRecommendations as any,
    });

    emitProgress(scanId, 'complete', 100);
  } catch (err: any) {
    await supabaseAdmin.from('scans').update({ status: 'failed' }).eq('id', scanId);
    emitProgress(scanId, 'failed', -1);
    console.error('[Scan Error]', err.message);
  }
}

async function runZipScan(scanId: string, filePath: string, userId: string) {
  try {
    const result = await analyzeZip(filePath, (stage, pct) => emitProgress(scanId, stage, pct));

    emitProgress(scanId, 'generating_ai_report', 85);
    const aiReport = await generateAIReport(result, result.detectedStack, 'zip');

    // ── Deterministic score — NEVER from AI ────────────────────
    const scoreResult = calculatePerformanceScore({
      issues: result.issues as DetectedIssue[],
      hasTests: result.structureScan?.projectStats.hasTests,
      hasDocker: result.structureScan?.projectStats.hasDocker,
      hasCiCd: result.structureScan?.projectStats.hasCiCd,
    });

    // Save issues to DB
    if (result.issues.length > 0) {
      await supabaseAdmin.from('issues').insert(
        result.issues.slice(0, 50).map(issue => ({
          scan_id: scanId,
          title: issue.title,
          description: issue.description,
          category: issue.category,
          severity: issue.severity,
          file_path: issue.filePath,
          line_number: issue.lineNumber,
          code_snippet: issue.codeSnippet,
          ai_fix: aiReport.codeFixes?.find((f: any) => f.issueTitle === issue.title)?.after || null,
          estimated_improvement_pct: issue.estimatedImprovementPct,
        }))
      );
    }

    await supabaseAdmin.from('scans').update({
      status: 'completed',
      overall_score: scoreResult.score,  // deterministic — never from AI
      issues_count: result.issues.length,
      critical_count: result.issues.filter(i => i.severity === 'critical').length,
      estimated_improvement: aiReport.estimatedTotalImprovement,
      raw_metrics: result as any,
      completed_at: new Date().toISOString(),
    }).eq('id', scanId);

    await supabaseAdmin.from('ai_reports').insert({
      scan_id: scanId,
      executive_summary: aiReport.executiveSummary,
      detailed_analysis: aiReport.detailedAnalysis,
      priority_actions: aiReport.priorityActions as any,
      code_fixes: aiReport.codeFixes as any,
      estimated_total_improvement: aiReport.estimatedTotalImprovement,
      architecture_recommendations: aiReport.architectureRecommendations as any,
    });

    // Cleanup uploaded file
    try { fs.unlinkSync(filePath); } catch { /* ignore */ }

    emitProgress(scanId, 'complete', 100);
  } catch (err: any) {
    await supabaseAdmin.from('scans').update({ status: 'failed' }).eq('id', scanId);
    emitProgress(scanId, 'failed', -1);
    console.error('[Zip Scan Error]', err.message);
  }
}

async function runGithubScan(scanId: string, repoUrl: string, userId: string, githubToken?: string) {
  try {
    const result = await fetchAndAnalyzeGithubRepo(repoUrl, githubToken, (stage, pct) =>
      emitProgress(scanId, stage, pct)
    );

    emitProgress(scanId, 'generating_ai_report', 88);
    const aiReport = await generateAIReport(result, result.detectedStack, 'github');

    // ── Deterministic score — NEVER from AI ────────────────────
    const scoreResult = calculatePerformanceScore({
      issues: result.issues as DetectedIssue[],
      hasTests: result.structureScan?.projectStats.hasTests,
      hasDocker: result.structureScan?.projectStats.hasDocker,
      hasCiCd: result.structureScan?.projectStats.hasCiCd,
    });

    if (result.issues.length > 0) {
      await supabaseAdmin.from('issues').insert(
        result.issues.slice(0, 50).map(issue => ({
          scan_id: scanId,
          title: issue.title,
          description: issue.description,
          category: issue.category,
          severity: issue.severity,
          file_path: issue.filePath,
          line_number: issue.lineNumber,
          code_snippet: issue.codeSnippet,
          ai_fix: aiReport.codeFixes?.find((f: any) => f.issueTitle === issue.title)?.after || null,
          estimated_improvement_pct: issue.estimatedImprovementPct,
        }))
      );
    }

    await supabaseAdmin.from('scans').update({
      status: 'completed',
      overall_score: scoreResult.score,  // deterministic — never from AI
      issues_count: result.issues.length,
      critical_count: result.issues.filter(i => i.severity === 'critical').length,
      estimated_improvement: aiReport.estimatedTotalImprovement,
      raw_metrics: result as any,
      completed_at: new Date().toISOString(),
    }).eq('id', scanId);

    await supabaseAdmin.from('ai_reports').insert({
      scan_id: scanId,
      executive_summary: aiReport.executiveSummary,
      detailed_analysis: aiReport.detailedAnalysis,
      priority_actions: aiReport.priorityActions as any,
      code_fixes: aiReport.codeFixes as any,
      estimated_total_improvement: aiReport.estimatedTotalImprovement,
      architecture_recommendations: aiReport.architectureRecommendations as any,
    });

    emitProgress(scanId, 'complete', 100);
  } catch (err: any) {
    await supabaseAdmin.from('scans').update({ status: 'failed' }).eq('id', scanId);
    emitProgress(scanId, 'failed', -1);
    console.error('[GitHub Scan Error]', err.message);
  }
}
