import { GoogleGenerativeAI } from '@google/generative-ai';
import { RawScanMetrics } from '../scanner/url-scanner.service';
import { CodeAnalysisResult, DetectedIssue } from '../scanner/zip-analyzer.service';
import { buildScanContext } from '../context/context-builder.service';
import { buildPerformancePromptV1 } from './prompts/performance-v1';
import { calculatePerformanceScore } from '../scoring/performance-score.service';
import { StructureIssue } from '../scanner/structure-scanner.service';
import { DependencyIssue } from '../scanner/dependency-scanner.service';

export interface AIReport {
  executiveSummary: string;
  overallScore: number;
  detailedAnalysis: string;
  priorityActions: PriorityAction[];
  codeFixes: CodeFix[];
  estimatedTotalImprovement: number;
  architectureRecommendations: ArchitectureRecommendation[];
  scoreExplanation?: string;
  /** True when Gemini API failed and we fell back to rule-based output */
  isFallback?: boolean;
}

export interface AIReference {
  scanner: string;
  file?: string;
  line?: number;
}

export interface ArchitectureRecommendation {
  title: string;
  reason: string;
  evidence: AIReference[];
  confidenceScore: number;
}

export interface PriorityAction {
  priority: number;
  title: string;
  description: string;
  impact: 'high' | 'medium' | 'low';
  effort: 'low' | 'medium' | 'high';
  estimatedImprovementPct: number;
  confidenceScore?: number;
  needsManualReview?: boolean;
  evidence?: AIReference[];
}

export interface CodeFix {
  issueTitle: string;
  filePath?: string;
  rootCause?: string;
  before: string;
  after: string;
  explanation: string;
  riskLevel?: string;
  difficulty?: string;
  estimatedTime?: string;
  confidenceScore?: number;
  evidence?: AIReference[];
}

let genAI: GoogleGenerativeAI | null = null;

function getGenAI(): GoogleGenerativeAI {
  if (!genAI) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY not configured');
    genAI = new GoogleGenerativeAI(apiKey);
  }
  return genAI;
}

/**
 * Generates AI report from scan results.
 *
 * CRITICAL CONTRACT:
 * - The performance score is ALWAYS calculated by `calculatePerformanceScore()` — never by Gemini.
 * - Gemini only EXPLAINS the pre-calculated score.
 * - The `overallScore` field in the returned AIReport is always the deterministic backend score.
 * - Gemini's own score suggestion is silently overridden.
 */
export async function generateAIReport(
  scanData: RawScanMetrics | CodeAnalysisResult,
  techStack: string[],
  sourceType: 'url' | 'zip' | 'github',
  sourceValue?: string,
  previousScan?: { id: string; score: number; issues?: any[] }
): Promise<AIReport> {
  const model = getGenAI().getGenerativeModel({
    model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    generationConfig: { responseMimeType: 'application/json' },
  });

  // ── Step 1: Calculate deterministic score (source of truth) ──────────────
  const codeData = 'issues' in scanData ? (scanData as CodeAnalysisResult) : null;
  const urlData = sourceType === 'url' ? (scanData as RawScanMetrics) : null;

  const scoreResult = calculatePerformanceScore({
    issues: codeData?.issues || [],
    security: urlData?.security,
    latencies: urlData?.latencies,
    hasTests: codeData?.structureScan?.projectStats.hasTests,
    hasDocker: codeData?.structureScan?.projectStats.hasDocker,
    hasCiCd: codeData?.structureScan?.projectStats.hasCiCd,
    hasInputValidation: !!codeData?.dependencyScan?.issues.some(i => i.title.includes('Input Validation') === false),
    hasStructuredLogger: !!codeData?.dependencyScan?.detectedPackages?.some(p => ['pino', 'winston', 'bunyan'].includes(p)),
  });

  // ── Step 2: Build structured context for AI ───────────────────────────────
  const context = buildScanContext({
    sourceType,
    codeAnalysis: codeData || undefined,
    urlMetrics: urlData || undefined,
    scoreResult,
    previousScan,
    projectName: sourceValue,
  });

  const prompt = buildPerformancePromptV1(context);

  try {
    const result = await model.generateContent(prompt);
    const text = result.response.text();
    const parsed = parseAIResponse(text);

    // ── CRITICAL: Override AI score with deterministic backend score ──────
    parsed.overallScore = scoreResult.score;
    parsed.isFallback = false;

    return parsed;
  } catch (err: any) {
    console.error('[AI Engine] Gemini API error — falling back to rule-based report:', err.message);
    return generateFallbackReport(scoreResult.score, codeData, urlData);
  }
}

function parseAIResponse(text: string): AIReport {
  try {
    // Strip markdown code fences if present
    const cleaned = text.replace(/^```(?:json)?\s*/m, '').replace(/\s*```$/m, '').trim();
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON object found in AI response');
    return JSON.parse(jsonMatch[0]) as AIReport;
  } catch (parseErr: any) {
    console.error('[AI Engine] Failed to parse Gemini response as JSON:', parseErr.message);
    throw parseErr; // Re-throw so caller uses fallback
  }
}

/**
 * Rule-based fallback report.
 *
 * GUARANTEE: No hardcoded recommendations.
 * Every output is derived from real scanner data.
 * If no scanner data → empty arrays.
 */
function generateFallbackReport(
  deterministicScore: number,
  codeData: CodeAnalysisResult | null,
  urlData: RawScanMetrics | null
): AIReport {
  const issues: DetectedIssue[] = codeData?.issues || [];
  const criticalIssues = issues.filter(i => i.severity === 'critical');
  const highIssues = issues.filter(i => i.severity === 'high');

  // Priority actions — derived from real critical/high issues only
  const priorityActions: PriorityAction[] = [
    ...criticalIssues.slice(0, 3),
    ...highIssues.slice(0, 2),
  ].map((issue, idx) => ({
    priority: idx + 1,
    title: issue.title,
    description: issue.description,
    impact: issue.severity === 'critical' ? 'high' : 'medium',
    effort: 'medium' as const,
    estimatedImprovementPct: issue.estimatedImprovementPct,
    confidenceScore: 70,
    needsManualReview: true,
  }));

  // Architecture recommendations — derived from real structure issues only
  const structureIssues: StructureIssue[] = codeData?.structureScan?.architectureIssues || [];
  const depIssues: DependencyIssue[] = codeData?.dependencyScan?.issues || [];

  const architectureRecommendations: ArchitectureRecommendation[] = [
    ...structureIssues.map(i => ({
      title: i.title,
      reason: i.recommendation,
      evidence: [{ scanner: 'Structure Scanner' }],
      confidenceScore: 90
    })),
    ...depIssues
      .filter(i => i.severity === 'high' || i.severity === 'critical')
      .slice(0, 3)
      .map(i => ({
        title: i.title,
        reason: i.recommendedAction,
        evidence: [{ scanner: 'Dependency Scanner' }],
        confidenceScore: 85
      })),
  ].slice(0, 5);

  // URL-specific issues
  if (urlData && !urlData.security.hasHttps) {
    architectureRecommendations.push({
      title: 'Missing HTTPS Encryption',
      reason: 'Enable HTTPS to encrypt all traffic in transit.',
      evidence: [{ scanner: 'URL Scanner' }],
      confidenceScore: 100
    });
  }

  // The fallback report does not generate code fixes.
  const codeFixes: CodeFix[] = [];

  // Build executive summary from real numbers
  const totalIssueCount = issues.filter(i => i.severity !== 'info').length;
  const executiveSummary = totalIssueCount > 0
    ? `Static analysis detected ${totalIssueCount} issues (${criticalIssues.length} critical, ${highIssues.length} high severity). Score: ${deterministicScore}/100. AI explanation unavailable — results are based on scanner findings only.`
    : `No significant issues detected during scan. Score: ${deterministicScore}/100. AI explanation unavailable — results are based on scanner findings only.`;

  const estimatedTotalImprovement = Math.min(
    70,
    issues.reduce((sum, i) => sum + (i.estimatedImprovementPct || 0), 0)
  );

  return {
    executiveSummary,
    overallScore: deterministicScore, // Always the deterministic backend score
    detailedAnalysis: `Rule-based fallback analysis. ${criticalIssues.length} critical and ${highIssues.length} high-severity issues found by static scanners. Gemini AI explanation was not available — please retry the scan for full AI insights.`,
    priorityActions,
    codeFixes,
    estimatedTotalImprovement,
    architectureRecommendations,
    isFallback: true,
  };
}
