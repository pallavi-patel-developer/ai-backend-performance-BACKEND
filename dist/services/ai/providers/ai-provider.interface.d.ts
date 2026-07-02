/**
 * AI Provider Interface
 *
 * All AI providers must implement this interface.
 * Swapping Gemini → OpenAI requires only changing AI_PROVIDER env var.
 */
import { ScoreBreakdown } from '../../scoring/performance-score.service';
import { DetectedIssue } from '../../scanner/zip-analyzer.service';
import { SecurityCheck } from '../../scanner/url-scanner.service';
export interface ScanContext {
    sourceType: 'url' | 'zip' | 'github';
    projectName?: string;
    framework: string;
    language: string;
    architecturePattern: string;
    routeCount: number;
    controllerCount: number;
    serviceCount: number;
    modelCount: number;
    middlewareCount: number;
    totalFiles: number;
    totalLines: number;
    totalDeps: number;
    vulnerableDeps: number;
    deprecatedDeps: string[];
    heavyDeps: string[];
    missingCriticalDeps: string[];
    criticalIssues: DetectedIssue[];
    highIssues: DetectedIssue[];
    totalIssueCount: number;
    issuesByCategory: Record<string, number>;
    avgLatencyMs?: number;
    p95LatencyMs?: number;
    p99LatencyMs?: number;
    availabilityPct?: number;
    securityScore?: number;
    apiHealthScore?: number;
    security?: SecurityCheck;
    performanceScore: number;
    scoreBreakdown: ScoreBreakdown;
    previousScore?: number;
    scoreDelta?: number;
    trendDirection?: 'improving' | 'degrading' | 'stable';
    criticalCodeSamples: CodeSample[];
}
export interface CodeSample {
    issue: string;
    filePath: string;
    lineNumber?: number;
    code: string;
    severity: string;
}
export interface AIReportResponse {
    executiveSummary: string;
    overallScore: number;
    detailedAnalysis: string;
    priorityActions: AIAction[];
    codeFixes: AICodeFix[];
    estimatedTotalImprovement: number;
    architectureRecommendations: string[];
    scoreExplanation: string;
}
export interface AIAction {
    priority: number;
    title: string;
    description: string;
    impact: 'high' | 'medium' | 'low';
    effort: 'low' | 'medium' | 'high';
    estimatedImprovementPct: number;
    confidenceScore: number;
    needsManualReview: boolean;
}
export interface AICodeFix {
    issueTitle: string;
    rootCause: string;
    filePath?: string;
    before: string;
    after: string;
    explanation: string;
    riskLevel: 'safe' | 'low' | 'medium' | 'high';
    difficulty: 'trivial' | 'easy' | 'medium' | 'hard';
    estimatedTime: string;
    confidenceScore: number;
}
export interface AIProvider {
    readonly name: string;
    readonly version: string;
    /**
     * Generate a full analysis report from scan context.
     * Context must already contain the deterministic score.
     */
    generateReport(context: ScanContext): Promise<AIReportResponse>;
    /**
     * Generate a brief trend explanation (previous vs. current scan).
     */
    generateTrendExplanation(previousScore: number, currentScore: number, newIssues: DetectedIssue[], resolvedIssues: DetectedIssue[]): Promise<string>;
    /**
     * Check if this provider is available (API key set, service reachable).
     */
    isAvailable(): Promise<boolean>;
}
