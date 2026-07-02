/**
 * AI Provider Interface
 *
 * All AI providers must implement this interface.
 * Swapping Gemini → OpenAI requires only changing AI_PROVIDER env var.
 */

import { ScoreBreakdown } from '../../scoring/performance-score.service';
import { DetectedIssue } from '../../scanner/zip-analyzer.service';
import { SecurityCheck, LatencyResult } from '../../scanner/url-scanner.service';

// ─── Scan Context (what we send to any AI provider) ───────────────────────────
export interface ScanContext {
  // Scan metadata
  sourceType: 'url' | 'zip' | 'github';
  projectName?: string;

  // Project identity
  framework: string;
  language: string;
  architecturePattern: string;

  // Structure counts
  routeCount: number;
  controllerCount: number;
  serviceCount: number;
  modelCount: number;
  middlewareCount: number;
  totalFiles: number;
  totalLines: number;

  // Dependencies
  totalDeps: number;
  vulnerableDeps: number;
  deprecatedDeps: string[];
  heavyDeps: string[];
  missingCriticalDeps: string[];

  // Static analysis summary
  criticalIssues: DetectedIssue[];   // Full objects for top critical
  highIssues: DetectedIssue[];       // Top 5 high issues
  mediumIssues: DetectedIssue[];     // Top 5 medium issues
  lowIssues: DetectedIssue[];        // Top 5 low issues
  totalIssueCount: number;
  issuesByCategory: Record<string, number>;

  // Runtime / URL metrics
  avgLatencyMs?: number;
  p95LatencyMs?: number;
  p99LatencyMs?: number;
  availabilityPct?: number;
  securityScore?: number;
  apiHealthScore?: number;
  security?: SecurityCheck;

  // Computed score (deterministic, backend-calculated)
  performanceScore: number;
  scoreBreakdown: ScoreBreakdown;

  // Trend (if previous scan exists)
  previousScore?: number;
  scoreDelta?: number;
  trendDirection?: 'improving' | 'degrading' | 'stable';

  // Code samples (max 3 critical examples with actual code)
  criticalCodeSamples: CodeSample[];
}

export interface CodeSample {
  issue: string;
  filePath: string;
  lineNumber?: number;
  code: string;
  severity: string;
}

// ─── AI Response Structure ─────────────────────────────────────────────────────
export interface AIReportResponse {
  executiveSummary: string;
  overallScore: number;           // Must match backend-calculated score ± 2
  detailedAnalysis: string;
  priorityActions: AIAction[];
  codeFixes: AICodeFix[];
  estimatedTotalImprovement: number;
  architectureRecommendations: ArchitectureRecommendation[];
  scoreExplanation: string;       // Gemini explains the deterministic score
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

export interface AIAction {
  priority: number;
  title: string;
  description: string;
  impact: 'high' | 'medium' | 'low';
  effort: 'low' | 'medium' | 'high';
  estimatedImprovementPct: number;
  confidenceScore: number;          // 0-100
  needsManualReview: boolean;       // true if confidenceScore < 70
  evidence?: AIReference[];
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
  estimatedTime: string;           // "30 minutes", "2 hours"
  confidenceScore: number;         // 0-100
  evidence?: AIReference[];
}

// ─── Provider Interface ────────────────────────────────────────────────────────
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
  generateTrendExplanation(
    previousScore: number,
    currentScore: number,
    newIssues: DetectedIssue[],
    resolvedIssues: DetectedIssue[]
  ): Promise<string>;

  /**
   * Check if this provider is available (API key set, service reachable).
   */
  isAvailable(): Promise<boolean>;
}
