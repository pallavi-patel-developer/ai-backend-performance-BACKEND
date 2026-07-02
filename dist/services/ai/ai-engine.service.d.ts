import { RawScanMetrics } from '../scanner/url-scanner.service';
import { CodeAnalysisResult } from '../scanner/zip-analyzer.service';
export interface AIReport {
    executiveSummary: string;
    overallScore: number;
    detailedAnalysis: string;
    priorityActions: PriorityAction[];
    codeFixes: CodeFix[];
    estimatedTotalImprovement: number;
    architectureRecommendations: string[];
    scoreExplanation?: string;
    /** True when Gemini API failed and we fell back to rule-based output */
    isFallback?: boolean;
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
export declare function generateAIReport(scanData: RawScanMetrics | CodeAnalysisResult, techStack: string[], sourceType: 'url' | 'zip' | 'github', sourceValue?: string, previousScan?: {
    id: string;
    score: number;
    issues?: any[];
}): Promise<AIReport>;
