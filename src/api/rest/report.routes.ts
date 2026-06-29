import { Router, Response } from 'express';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.middleware';
import { supabaseAdmin, DEMO_MODE } from '../../config/supabase';
import { generatePdfReport } from '../../services/report/pdf-generator.service';

export const reportRouter = Router();

/**
 * GET /api/report/dashboard/stats
 * Get aggregated stats for the user's dashboard
 * NOTE: This route MUST be defined before /:scanId to prevent "dashboard" being matched as scanId
 */
reportRouter.get('/dashboard/stats', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;

  if (DEMO_MODE) {
    res.json({
      performanceScore: 62,
      issuesFound: 14,
      criticalIssues: 4,
      estimatedImprovement: 75,
      averageLatency: 420,
      totalScans: 3,
      trend: [
        { date: 'Jun 7', score: 45 },
        { date: 'Jun 8', score: 48 },
        { date: 'Jun 9', score: 52 },
        { date: 'Jun 10', score: 55 },
        { date: 'Jun 11', score: 60 },
        { date: 'Jun 12', score: 58 },
        { date: 'Jun 13', score: 62 },
      ],
    });
    return;
  }

  const { data: scans } = await supabaseAdmin
    .from('scans')
    .select('overall_score, issues_count, critical_count, estimated_improvement, avg_latency_ms, created_at, status')
    .eq('user_id', userId)
    .eq('status', 'completed')
    .order('created_at', { ascending: false })
    .limit(30);

  if (!scans || scans.length === 0) {
    res.json({
      performanceScore: 0,
      issuesFound: 0,
      criticalIssues: 0,
      estimatedImprovement: 0,
      averageLatency: 0,
      totalScans: 0,
      trend: [],
    });
    return;
  }

  const latest = scans[0];
  const trend = scans.slice(0, 7).reverse().map((s: any) => ({
    date: new Date(s.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    score: s.overall_score || 0,
  }));

  res.json({
    performanceScore: latest.overall_score || 0,
    issuesFound: latest.issues_count || 0,
    criticalIssues: latest.critical_count || 0,
    estimatedImprovement: latest.estimated_improvement || 0,
    averageLatency: latest.avg_latency_ms || 0,
    totalScans: scans.length,
    trend,
  });
});

/**
 * GET /api/report/issues/all
 * Retrieve all issues across scans for the authenticated user
 */
reportRouter.get('/issues/all', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;

  if (DEMO_MODE) {
    res.json([]);
    return;
  }

  // Get all scans for this user
  const { data: scans, error: scansError } = await supabaseAdmin
    .from('scans')
    .select('id')
    .eq('user_id', userId);

  if (scansError || !scans || scans.length === 0) {
    res.json([]);
    return;
  }

  const scanIds = scans.map(s => s.id);

  // Get all issues for these scans
  const { data: issues, error: issuesError } = await supabaseAdmin
    .from('issues')
    .select('*')
    .in('scan_id', scanIds)
    .order('created_at', { ascending: false });

  if (issuesError || !issues) {
    res.status(500).json({ error: 'Failed to fetch issues' });
    return;
  }

  res.json(issues);
});

/**
 * GET /api/report/issues/:issueId
 * Get details for a specific issue
 */
reportRouter.get('/issues/:issueId', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const { issueId } = req.params;

  if (DEMO_MODE) {
    res.status(404).json({ error: 'Issue not found' });
    return;
  }

  // Get issue details
  const { data: issue, error: issueError } = await supabaseAdmin
    .from('issues')
    .select('*')
    .eq('id', issueId)
    .single();

  if (issueError || !issue) {
    res.status(404).json({ error: 'Issue not found' });
    return;
  }

  // Verify scan ownership
  const { data: scan } = await supabaseAdmin
    .from('scans')
    .select('user_id')
    .eq('id', issue.scan_id)
    .single();

  if (!scan || scan.user_id !== req.user!.id) {
    res.status(404).json({ error: 'Issue not found' });
    return;
  }

  res.json(issue);
});

/**
 * GET /api/report/:scanId
 * Get AI report for a scan
 */
reportRouter.get('/:scanId', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const { scanId } = req.params;

  if (DEMO_MODE) {
    res.json({
      id: `report-${scanId}`,
      scan_id: scanId,
      executive_summary: 'Analysis detected performance issues including N+1 queries, synchronous blocking operations, and missing caching layers.',
      detailed_analysis: 'Static analysis found multiple anti-patterns that significantly impact backend performance and security. The most critical issues involve synchronous crypto operations blocking the Node.js event loop.',
      priority_actions: [
        {
          priority: 1,
          title: 'Replace Synchronous Crypto Operations',
          description: 'Replace bcrypt.hashSync with bcrypt.hash and similar async alternatives',
          impact: 'high',
          effort: 'low',
          estimatedImprovementPct: 40,
        },
        {
          priority: 2,
          title: 'Fix N+1 Query Patterns',
          description: 'Use batch queries or eager loading instead of queries inside loops',
          impact: 'high',
          effort: 'medium',
          estimatedImprovementPct: 60,
        },
        {
          priority: 3,
          title: 'Add Redis Caching Layer',
          description: 'Cache frequently accessed configuration and user data with a 1-hour TTL',
          impact: 'medium',
          effort: 'medium',
          estimatedImprovementPct: 20,
        },
      ],
      code_fixes: [],
      estimated_total_improvement: 75,
    });
    return;
  }

  // Verify ownership
  const { data: scan } = await supabaseAdmin
    .from('scans')
    .select('user_id')
    .eq('id', scanId)
    .single();

  if (!scan || scan.user_id !== req.user!.id) {
    res.status(404).json({ error: 'Report not found' });
    return;
  }

  const { data: report, error } = await supabaseAdmin
    .from('ai_reports')
    .select('*')
    .eq('scan_id', scanId)
    .single();

  if (error || !report) {
    res.status(404).json({ error: 'Report not yet available. Scan may still be running.' });
    return;
  }

  res.json(report);
});

/**
 * GET /api/report/:scanId/issues
 * Get all issues for a scan with optional filtering
 */
reportRouter.get('/:scanId/issues', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const { scanId } = req.params;
  const { severity, category } = req.query;

  if (DEMO_MODE) {
    res.json([]);
    return;
  }

  const { data: scan } = await supabaseAdmin
    .from('scans')
    .select('user_id')
    .eq('id', scanId)
    .single();

  if (!scan || scan.user_id !== req.user!.id) {
    res.status(404).json({ error: 'Scan not found' });
    return;
  }

  let query = supabaseAdmin
    .from('issues')
    .select('*')
    .eq('scan_id', scanId)
    .order('severity', { ascending: true });

  if (severity) query = query.eq('severity', severity);
  if (category) query = query.eq('category', category);

  const { data, error } = await query;

  if (error) {
    res.status(500).json({ error: 'Failed to fetch issues' });
    return;
  }

  res.json(data);
});

/**
 * PATCH /api/report/issues/:issueId/resolve
 * Mark an issue as resolved
 */
reportRouter.patch('/issues/:issueId/resolve', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const { issueId } = req.params;

  if (DEMO_MODE) {
    res.json({ id: issueId, is_resolved: true });
    return;
  }

  const { data, error } = await supabaseAdmin
    .from('issues')
    .update({ is_resolved: true })
    .eq('id', issueId)
    .select()
    .single();

  if (error) {
    res.status(500).json({ error: 'Failed to update issue' });
    return;
  }

  res.json(data);
});

/**
 * GET /api/report/:scanId/pdf
 * Download the AI report as a PDF
 */
reportRouter.get('/:scanId/pdf', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const { scanId } = req.params;

  try {
    // Verify ownership
    if (!DEMO_MODE) {
      const { data: scan } = await supabaseAdmin
        .from('scans')
        .select('user_id')
        .eq('id', scanId)
        .single();

      if (!scan || scan.user_id !== req.user!.id) {
        res.status(404).json({ error: 'Scan not found' });
        return;
      }
    }

    const pdfBuffer = await generatePdfReport(scanId as string);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=PerfDoctor_Report_${scanId}.pdf`);
    res.send(pdfBuffer);
  } catch (err: any) {
    console.error('[PDF Generator] Error:', err.message);
    res.status(500).json({ error: 'Failed to generate PDF report' });
  }
});
