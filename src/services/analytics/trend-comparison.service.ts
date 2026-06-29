/**
 * Trend Comparison Engine
 *
 * Compares the current scan against the previous scan for the same project/URL.
 * Generates a diff of: new issues, resolved issues, metric deltas.
 * AI (Gemini) provides a human-readable trend summary.
 */

import { supabaseAdmin, DEMO_MODE } from '../../config/supabase';
import { getAIProvider } from '../ai/ai-provider-factory';
import { DetectedIssue } from '../scanner/zip-analyzer.service';

export interface MetricDelta {
  metric: string;
  previous: number;
  current: number;
  delta: number;
  direction: 'improved' | 'degraded' | 'unchanged';
}

export interface ScanTrend {
  previousScanId: string;
  currentScanId: string;
  previousScore: number;
  currentScore: number;
  scoreDelta: number;
  trendDirection: 'improving' | 'degrading' | 'stable';
  newIssues: DetectedIssue[];
  resolvedIssues: DetectedIssue[];
  metricDeltas: MetricDelta[];
  trendSummary: string;  // AI-generated explanation
}

// In-memory demo trend store
export const demoTrends = new Map<string, ScanTrend>();

/**
 * Find the most recent previous scan for the same user + source.
 * Returns null if this is the first scan for this source.
 */
export async function findPreviousScan(
  userId: string,
  sourceType: string,
  sourceValue: string,
  currentScanId: string
): Promise<{ id: string; score: number; issues: DetectedIssue[] } | null> {
  if (DEMO_MODE) {
    // Demo mode: no previous scans available
    return null;
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('scans')
      .select('id, overall_score, raw_metrics')
      .eq('user_id', userId)
      .eq('source_type', sourceType)
      .eq('source_value', sourceValue)
      .eq('status', 'completed')
      .neq('id', currentScanId)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();

    if (error || !data) return null;

    const previousIssues: DetectedIssue[] = (data as any).raw_metrics?.issues || [];

    return {
      id: (data as any).id,
      score: (data as any).overall_score || 0,
      issues: previousIssues,
    };
  } catch {
    return null;
  }
}

/**
 * Generate a trend comparison between two scans.
 */
export async function generateScanTrend(params: {
  currentScanId: string;
  previousScanId: string;
  previousScore: number;
  currentScore: number;
  currentIssues: DetectedIssue[];
  previousIssues: DetectedIssue[];
  currentMetrics?: Record<string, number>;
  previousMetrics?: Record<string, number>;
}): Promise<ScanTrend> {
  const {
    currentScanId, previousScanId,
    previousScore, currentScore,
    currentIssues, previousIssues,
    currentMetrics = {}, previousMetrics = {},
  } = params;

  const scoreDelta = currentScore - previousScore;
  const trendDirection: ScanTrend['trendDirection'] =
    scoreDelta > 2 ? 'improving' : scoreDelta < -2 ? 'degrading' : 'stable';

  // ── Diff issues (by title + category — ORM/file-independent) ─────────────
  const previousTitles = new Set(previousIssues.map(i => `${i.title}|${i.category}`));
  const currentTitles = new Set(currentIssues.map(i => `${i.title}|${i.category}`));

  const newIssues = currentIssues.filter(i => !previousTitles.has(`${i.title}|${i.category}`));
  const resolvedIssues = previousIssues.filter(i => !currentTitles.has(`${i.title}|${i.category}`));

  // ── Metric deltas ─────────────────────────────────────────────────────────
  const metricDeltas: MetricDelta[] = [];
  const allMetricKeys = new Set([...Object.keys(currentMetrics), ...Object.keys(previousMetrics)]);

  for (const key of allMetricKeys) {
    const prev = previousMetrics[key] || 0;
    const curr = currentMetrics[key] || 0;
    const delta = curr - prev;
    if (Math.abs(delta) < 0.01) continue; // Skip negligible changes

    // For latency and issue counts, lower is better
    const lowerIsBetter = key.includes('latency') || key.includes('issues') || key.includes('critical');
    const direction: MetricDelta['direction'] =
      Math.abs(delta) < 1 ? 'unchanged' :
      lowerIsBetter ? (delta < 0 ? 'improved' : 'degraded') :
      (delta > 0 ? 'improved' : 'degraded');

    metricDeltas.push({ metric: key, previous: prev, current: curr, delta, direction });
  }

  // ── Get AI trend summary ──────────────────────────────────────────────────
  let trendSummary: string;
  try {
    const provider = getAIProvider();
    trendSummary = await provider.generateTrendExplanation(
      previousScore, currentScore, newIssues, resolvedIssues
    );
  } catch {
    trendSummary = buildFallbackTrendSummary(scoreDelta, trendDirection, newIssues.length, resolvedIssues.length);
  }

  const trend: ScanTrend = {
    previousScanId,
    currentScanId,
    previousScore,
    currentScore,
    scoreDelta,
    trendDirection,
    newIssues: newIssues.slice(0, 10),
    resolvedIssues: resolvedIssues.slice(0, 10),
    metricDeltas,
    trendSummary,
  };

  // ── Persist trend ─────────────────────────────────────────────────────────
  await saveTrend(trend);

  return trend;
}

// ── Persistence ────────────────────────────────────────────────────────────────

async function saveTrend(trend: ScanTrend): Promise<void> {
  if (DEMO_MODE) {
    demoTrends.set(trend.currentScanId, trend);
    return;
  }

  try {
    await supabaseAdmin.from('scan_trends').insert({
      previous_scan_id: trend.previousScanId,
      current_scan_id: trend.currentScanId,
      previous_score: trend.previousScore,
      current_score: trend.currentScore,
      score_delta: trend.scoreDelta,
      trend_direction: trend.trendDirection,
      new_issues_count: trend.newIssues.length,
      resolved_issues_count: trend.resolvedIssues.length,
      metric_deltas: trend.metricDeltas as any,
      trend_summary: trend.trendSummary,
      created_at: new Date().toISOString(),
    });
  } catch (err: any) {
    console.warn('[TrendEngine] Failed to save trend:', err.message);
  }
}

export async function getTrendForScan(scanId: string): Promise<ScanTrend | null> {
  if (DEMO_MODE) {
    return demoTrends.get(scanId) || null;
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('scan_trends')
      .select('*')
      .eq('current_scan_id', scanId)
      .single();

    if (error || !data) return null;
    return data as any;
  } catch {
    return null;
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function buildFallbackTrendSummary(
  delta: number,
  direction: ScanTrend['trendDirection'],
  newCount: number,
  resolvedCount: number
): string {
  const change = Math.abs(delta);
  const dirWord = direction === 'improving' ? 'improved' : direction === 'degrading' ? 'degraded' : 'remained stable';

  return `Backend performance ${dirWord} by ${change} point${change !== 1 ? 's' : ''} since the last scan. ${resolvedCount} issue${resolvedCount !== 1 ? 's' : ''} resolved, ${newCount} new issue${newCount !== 1 ? 's' : ''} introduced.`;
}
