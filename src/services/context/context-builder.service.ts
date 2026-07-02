/**
 * Structured Context Builder
 *
 * Transforms raw scan results into a structured ScanContext object.
 * This is what gets sent to the AI provider — never raw code or large files.
 *
 * Principles:
 * - Never send entire file contents to AI
 * - Only send the top N critical/high issues with code snippets
 * - Include pre-calculated deterministic score
 * - Include trend data if a previous scan exists
 */

import { ScanContext, CodeSample } from '../ai/providers/ai-provider.interface';
import { CodeAnalysisResult, DetectedIssue } from '../scanner/zip-analyzer.service';
import { RawScanMetrics } from '../scanner/url-scanner.service';
import { PerformanceScoreResult } from '../scoring/performance-score.service';

export interface ContextBuildInput {
  sourceType: 'url' | 'zip' | 'github';
  codeAnalysis?: CodeAnalysisResult;
  urlMetrics?: RawScanMetrics;
  scoreResult: PerformanceScoreResult;
  previousScan?: {
    score: number;
    id: string;
  };
  projectName?: string;
}

/**
 * Build a structured context object for the AI provider.
 * This is the single place where we decide what the AI sees.
 */
export function buildScanContext(input: ContextBuildInput): ScanContext {
  const { sourceType, codeAnalysis, urlMetrics, scoreResult, previousScan, projectName } = input;

  // ── Issue classification ──────────────────────────────────────────────────
  const allIssues = codeAnalysis?.issues || [];
  const criticalIssues = allIssues.filter(i => i.severity === 'critical');
  const highIssues = allIssues.filter(i => i.severity === 'high');
  const mediumIssues = allIssues.filter(i => i.severity === 'medium');
  const lowIssues = allIssues.filter(i => i.severity === 'low');
  const totalIssueCount = allIssues.filter(i => i.severity !== 'info').length;

  // ── Issues by category ────────────────────────────────────────────────────
  const issuesByCategory: Record<string, number> = {};
  for (const issue of allIssues) {
    if (issue.severity === 'info') continue;
    const cat = issue.category || 'other';
    issuesByCategory[cat] = (issuesByCategory[cat] || 0) + 1;
  }

  // ── Top critical code samples (max 3) ─────────────────────────────────────
  const criticalCodeSamples: CodeSample[] = criticalIssues
    .filter(i => i.codeSnippet && i.codeSnippet.length > 0)
    .slice(0, 3)
    .map(i => ({
      issue: i.title,
      filePath: i.filePath || 'unknown',
      lineNumber: i.lineNumber,
      code: (i.codeSnippet || '').slice(0, 300), // Hard cap: 300 chars per snippet
      severity: i.severity,
    }));

  // ── Structure data ─────────────────────────────────────────────────────────
  const structure = codeAnalysis?.structureScan;
  const depScan = codeAnalysis?.dependencyScan;

  const getLayerCount = (name: string) =>
    structure?.layers.find(l => l.name === name)?.files.length || 0;

  // ── Trend ──────────────────────────────────────────────────────────────────
  let trendDirection: ScanContext['trendDirection'];
  let scoreDelta: number | undefined;

  if (previousScan) {
    scoreDelta = scoreResult.score - previousScan.score;
    if (scoreDelta > 2) trendDirection = 'improving';
    else if (scoreDelta < -2) trendDirection = 'degrading';
    else trendDirection = 'stable';
  }

  // ── Build final context ────────────────────────────────────────────────────
  return {
    sourceType,
    projectName,

    // Project identity
    framework: detectFramework(depScan?.detectedPackages || [], codeAnalysis?.detectedStack || []),
    language: detectLanguage(codeAnalysis?.detectedStack || []),
    architecturePattern: structure?.detectedPattern || 'Unknown',

    // Structure counts
    routeCount: getLayerCount('Routes'),
    controllerCount: getLayerCount('Controllers'),
    serviceCount: getLayerCount('Services'),
    modelCount: getLayerCount('Models'),
    middlewareCount: getLayerCount('Middleware'),
    totalFiles: structure?.projectStats.totalFiles || codeAnalysis?.filesAnalyzed || 0,
    totalLines: codeAnalysis?.totalLines || 0,

    // Dependencies
    totalDeps: depScan?.packageCount || 0,
    vulnerableDeps: depScan?.vulnerableCount || 0,
    deprecatedDeps: depScan?.issues
      .filter(i => i.title.startsWith('Deprecated'))
      .map(i => i.packageName)
      .slice(0, 5) || [],
    heavyDeps: depScan?.issues
      .filter(i => i.title.startsWith('Heavy'))
      .map(i => i.packageName)
      .slice(0, 5) || [],
    missingCriticalDeps: depScan?.issues
      .filter(i => i.title.startsWith('No ') || i.title.startsWith('Missing'))
      .map(i => i.packageName)
      .slice(0, 5) || [],

    // Issues
    criticalIssues: criticalIssues.slice(0, 8),
    highIssues: highIssues.slice(0, 5),
    mediumIssues: mediumIssues.slice(0, 5),
    lowIssues: lowIssues.slice(0, 5),
    totalIssueCount,
    issuesByCategory,

    // Runtime metrics (from URL scan)
    avgLatencyMs: urlMetrics?.latencies[0]?.avg,
    p95LatencyMs: urlMetrics?.latencies[0]?.p95,
    p99LatencyMs: urlMetrics?.latencies[0]?.p99,
    availabilityPct: (urlMetrics as any)?.availabilityPct,
    securityScore: urlMetrics?.security.score,
    apiHealthScore: (urlMetrics as any)?.apiHealthScore,
    security: urlMetrics?.security,

    // Deterministic score (backend-calculated)
    performanceScore: scoreResult.score,
    scoreBreakdown: scoreResult.breakdown,

    // Trend
    previousScore: previousScan?.score,
    scoreDelta,
    trendDirection,

    // Code samples
    criticalCodeSamples,
  };
}

// ── Helpers ──────────────────────────────────────────────────────────────────────

function detectFramework(packages: string[], stack: string[]): string {
  if (packages.includes('express') || stack.includes('express')) return 'Express.js';
  if (packages.includes('fastify') || stack.includes('fastify')) return 'Fastify';
  if (packages.includes('@nestjs/core') || stack.includes('nestjs')) return 'NestJS';
  if (packages.includes('koa') || stack.includes('koa')) return 'Koa';
  if (packages.includes('hapi') || packages.includes('@hapi/hapi')) return 'Hapi';
  if (packages.includes('restify')) return 'Restify';
  return 'Unknown';
}

function detectLanguage(stack: string[]): string {
  if (stack.includes('typescript') || stack.some(s => s.includes('typescript'))) return 'TypeScript';
  if (stack.includes('javascript')) return 'JavaScript';
  return 'JavaScript/TypeScript';
}
