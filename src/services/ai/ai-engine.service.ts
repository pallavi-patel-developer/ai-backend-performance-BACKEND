/**
 * AI Engine Orchestrator
 *
 * This service is now a thin wrapper.
 * It coordinates:
 * 1. Performance score calculation
 * 2. Context building
 * 3. Delegating to the active AI provider (Gemini/OpenAI)
 */

import { RawScanMetrics } from '../scanner/url-scanner.service';
import { CodeAnalysisResult } from '../scanner/zip-analyzer.service';
import { getAIProvider } from './ai-provider-factory';
import { buildScanContext, ContextBuildInput } from '../context/context-builder.service';
import { calculatePerformanceScore, PerformanceScoreResult } from '../scoring/performance-score.service';
import { AIReportResponse, AIAction, AICodeFix, ScanContext } from './providers/ai-provider.interface';

// Re-export types to avoid breaking existing imports
export type AIReport = AIReportResponse;
export type PriorityAction = AIAction;
export type CodeFix = AICodeFix;

export async function generateAIReport(
  scanData: RawScanMetrics | CodeAnalysisResult,
  techStack: string[],
  sourceType: 'url' | 'zip' | 'github',
  projectName?: string,
  previousScan?: { id: string; score: number; issues: any[] }
): Promise<AIReport> {
  const isUrlScan = sourceType === 'url';
  const urlData = isUrlScan ? (scanData as RawScanMetrics) : undefined;
  const codeData = !isUrlScan ? (scanData as CodeAnalysisResult) : undefined;

  // 1. Calculate deterministic score
  const deps = codeData?.dependencyScan?.detectedPackages || [];
  const scoreResult = calculatePerformanceScore({
    issues: codeData?.issues || [],
    security: urlData?.security,
    latencies: urlData?.latencies,
    hasTests: codeData?.structureScan?.projectStats?.hasTests,
    hasDocker: codeData?.structureScan?.projectStats?.hasDocker,
    hasCiCd: codeData?.structureScan?.projectStats?.hasCiCd,
    hasInputValidation: deps.includes('zod') || deps.includes('joi') || deps.includes('yup'),
    hasStructuredLogger: deps.includes('pino') || deps.includes('winston') || deps.includes('bunyan'),
  });

  // 2. Build AI context
  const contextInput: ContextBuildInput = {
    sourceType,
    codeAnalysis: codeData,
    urlMetrics: urlData,
    scoreResult,
    projectName,
    previousScan,
  };

  const context = buildScanContext(contextInput);

  // 3. Delegate to AI Provider
  const provider = getAIProvider();
  
  if (!(await provider.isAvailable())) {
    console.warn(`[AIEngine] Active provider '${provider.name}' is not available (missing API key). Falling back to rule-based report.`);
    return generateFallbackReport(context, scoreResult);
  }

  try {
    const report = await provider.generateReport(context);
    return report;
  } catch (err: any) {
    console.error(`[AIEngine] AI Provider '${provider.name}' failed:`, err.message);
    return generateFallbackReport(context, scoreResult);
  }
}

function generateFallbackReport(context: ScanContext, scoreResult: PerformanceScoreResult): AIReport {
  return {
    executiveSummary: `Automated backend analysis completed. The overall health score is ${scoreResult.score}/100 (Grade: ${scoreResult.breakdown.grade}). AI analysis is currently unavailable.`,
    overallScore: scoreResult.score,
    scoreExplanation: `Score computed deterministically: ${scoreResult.summary}`,
    detailedAnalysis: `A total of ${context.totalIssueCount} issues were found. Please address the critical and high severity issues listed below.`,
    priorityActions: context.criticalIssues.slice(0, 5).map((issue: any, idx: number) => ({
      priority: idx + 1,
      title: issue.title,
      description: issue.description,
      impact: 'high',
      effort: 'medium',
      estimatedImprovementPct: issue.estimatedImprovementPct || 10,
      confidenceScore: 100,
      needsManualReview: false,
    })),
    codeFixes: [],
    estimatedTotalImprovement: 20,
    architectureRecommendations: [
      'Implement structured logging',
      'Add input validation',
      'Set up CI/CD pipeline'
    ],
  };
}
