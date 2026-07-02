import { Router, Response } from 'express';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.middleware';
import { supabaseAdmin } from '../../config/supabase';

export const reportRouter = Router();

/**
 * GET /api/report/:scanId
 * Get AI report for a scan
 */
reportRouter.get('/:scanId', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const { scanId } = req.params;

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
 * GET /api/report/dashboard/stats
 * Get aggregated stats for the user's dashboard
 */
reportRouter.get('/dashboard/stats', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;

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
  const trend = scans.slice(0, 7).reverse().map(s => ({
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
