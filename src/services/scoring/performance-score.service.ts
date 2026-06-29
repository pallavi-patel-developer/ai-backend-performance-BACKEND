/**
 * Deterministic Performance Score Calculator
 *
 * The backend calculates the performance score.
 * Gemini only EXPLAINS it — never generates it.
 *
 * Formula:
 *   baseScore = 100
 *   − criticalIssues × 20
 *   − highIssues × 8
 *   − mediumIssues × 3
 *   − lowIssues × 1
 *   + bonuses (tests, Docker, CI/CD, HTTPS, rate limiting)
 *   − latencyPenalty
 *   − securityPenalty
 */

import { DetectedIssue } from '../scanner/zip-analyzer.service';
import { SecurityCheck, LatencyResult } from '../scanner/url-scanner.service';

export type ScoreGrade = 'A' | 'B' | 'C' | 'D' | 'F';

export interface ScoreBreakdown {
  baseScore: number;
  criticalPenalty: number;
  highPenalty: number;
  mediumPenalty: number;
  lowPenalty: number;
  latencyPenalty: number;
  securityPenalty: number;
  bonusPoints: number;
  bonusReasons: string[];
  finalScore: number;
  grade: ScoreGrade;
  categoryScores: {
    codeQuality: number;
    security: number;
    performance: number;
    architecture: number;
    database: number;
  };
}

export interface PerformanceScoreResult {
  score: number;
  grade: ScoreGrade;
  breakdown: ScoreBreakdown;
  summary: string;
}

// ─── Score Configuration ───────────────────────────────────────────────────────
const PENALTIES = {
  critical: 20,
  high: 8,
  medium: 3,
  low: 1,
};

const BONUSES = {
  hasTests: 5,
  hasDocker: 3,
  hasCiCd: 3,
  hasHttps: 4,
  hasRateLimit: 3,
  hasHSTS: 2,
  hasCSP: 2,
  hasInputValidation: 3,
  hasStructuredLogger: 2,
};

const LATENCY_THRESHOLDS = {
  excellent: 200,  // < 200ms → no penalty
  good: 500,       // 200–500ms → small penalty
  acceptable: 800, // 500–800ms → medium penalty
  slow: 1500,      // 800–1500ms → large penalty
  // > 1500ms → max penalty
};

/**
 * Calculates a deterministic performance score from scan results.
 * This is the single source of truth for the score — AI does not generate it.
 */
export function calculatePerformanceScore(params: {
  issues: DetectedIssue[];
  security?: SecurityCheck;
  latencies?: LatencyResult[];
  hasTests?: boolean;
  hasDocker?: boolean;
  hasCiCd?: boolean;
  hasInputValidation?: boolean;
  hasStructuredLogger?: boolean;
}): PerformanceScoreResult {
  const { issues, security, latencies, hasTests, hasDocker, hasCiCd, hasInputValidation, hasStructuredLogger } = params;

  // ── Count issues by severity ──────────────────────────────────────────────
  const criticalCount = issues.filter(i => i.severity === 'critical').length;
  const highCount = issues.filter(i => i.severity === 'high').length;
  const mediumCount = issues.filter(i => i.severity === 'medium').length;
  const lowCount = issues.filter(i => i.severity === 'low').length;

  // ── Calculate penalties ───────────────────────────────────────────────────
  const criticalPenalty = Math.min(60, criticalCount * PENALTIES.critical);
  const highPenalty = Math.min(30, highCount * PENALTIES.high);
  const mediumPenalty = Math.min(15, mediumCount * PENALTIES.medium);
  const lowPenalty = Math.min(5, lowCount * PENALTIES.low);

  // ── Latency penalty ───────────────────────────────────────────────────────
  let latencyPenalty = 0;
  if (latencies && latencies.length > 0) {
    const avgLatency = latencies.reduce((sum, l) => sum + l.avg, 0) / latencies.length;
    if (avgLatency > LATENCY_THRESHOLDS.slow) {
      latencyPenalty = 15;
    } else if (avgLatency > LATENCY_THRESHOLDS.acceptable) {
      latencyPenalty = 8;
    } else if (avgLatency > LATENCY_THRESHOLDS.good) {
      latencyPenalty = 3;
    }
  }

  // ── Security penalty ──────────────────────────────────────────────────────
  let securityPenalty = 0;
  if (security) {
    if (!security.hasHttps) securityPenalty += 10;
    if (!security.hasHSTS) securityPenalty += 3;
    if (!security.hasCSP) securityPenalty += 3;
    if (security.hasCORSWildcard) securityPenalty += 4;
    if (!security.hasRateLimit) securityPenalty += 4;
  }

  // ── Bonus points ──────────────────────────────────────────────────────────
  let bonusPoints = 0;
  const bonusReasons: string[] = [];

  if (hasTests) { bonusPoints += BONUSES.hasTests; bonusReasons.push('Has test suite (+5)'); }
  if (hasDocker) { bonusPoints += BONUSES.hasDocker; bonusReasons.push('Has Docker (+3)'); }
  if (hasCiCd) { bonusPoints += BONUSES.hasCiCd; bonusReasons.push('Has CI/CD (+3)'); }
  if (hasInputValidation) { bonusPoints += BONUSES.hasInputValidation; bonusReasons.push('Has input validation (+3)'); }
  if (hasStructuredLogger) { bonusPoints += BONUSES.hasStructuredLogger; bonusReasons.push('Has structured logging (+2)'); }
  if (security?.hasHttps) { bonusPoints += BONUSES.hasHttps; bonusReasons.push('HTTPS enabled (+4)'); }
  if (security?.hasRateLimit) { bonusPoints += BONUSES.hasRateLimit; bonusReasons.push('Rate limiting enabled (+3)'); }
  if (security?.hasHSTS) { bonusPoints += BONUSES.hasHSTS; bonusReasons.push('HSTS enabled (+2)'); }
  if (security?.hasCSP) { bonusPoints += BONUSES.hasCSP; bonusReasons.push('CSP enabled (+2)'); }

  // ── Calculate final score ─────────────────────────────────────────────────
  const totalPenalty = criticalPenalty + highPenalty + mediumPenalty + lowPenalty + latencyPenalty + securityPenalty;
  const finalScore = Math.max(0, Math.min(100, Math.round(100 - totalPenalty + bonusPoints)));
  const grade = scoreToGrade(finalScore);

  // ── Category scores ───────────────────────────────────────────────────────
  const categoryIssues = groupByCategory(issues);
  const categoryScores = {
    codeQuality: calculateCategoryScore(categoryIssues['code_quality'] || [], categoryIssues['cpu'] || []),
    security: calculateCategoryScore(categoryIssues['security'] || [], [], security),
    performance: calculateCategoryScore(categoryIssues['database'] || [], categoryIssues['memory'] || []),
    architecture: calculateCategoryScore(categoryIssues['architecture'] || []),
    database: calculateCategoryScore(categoryIssues['database'] || []),
  };

  // ── Score breakdown ───────────────────────────────────────────────────────
  const breakdown: ScoreBreakdown = {
    baseScore: 100,
    criticalPenalty: -criticalPenalty,
    highPenalty: -highPenalty,
    mediumPenalty: -mediumPenalty,
    lowPenalty: -lowPenalty,
    latencyPenalty: -latencyPenalty,
    securityPenalty: -securityPenalty,
    bonusPoints,
    bonusReasons,
    finalScore,
    grade,
    categoryScores,
  };

  // ── Human-readable summary ────────────────────────────────────────────────
  const summary = buildScoreSummary(finalScore, grade, criticalCount, highCount, bonusReasons);

  return { score: finalScore, grade, breakdown, summary };
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function scoreToGrade(score: number): ScoreGrade {
  if (score >= 90) return 'A';
  if (score >= 75) return 'B';
  if (score >= 60) return 'C';
  if (score >= 40) return 'D';
  return 'F';
}

function groupByCategory(issues: DetectedIssue[]): Record<string, DetectedIssue[]> {
  return issues.reduce((acc, issue) => {
    const cat = issue.category || 'other';
    if (!acc[cat]) acc[cat] = [];
    acc[cat].push(issue);
    return acc;
  }, {} as Record<string, DetectedIssue[]>);
}

function calculateCategoryScore(
  ...issueLists: (DetectedIssue[] | SecurityCheck | undefined)[]
): number {
  let penalty = 0;
  for (const list of issueLists) {
    if (!list || !Array.isArray(list)) continue;
    const issues = list as DetectedIssue[];
    penalty += issues.filter(i => i.severity === 'critical').length * 20;
    penalty += issues.filter(i => i.severity === 'high').length * 8;
    penalty += issues.filter(i => i.severity === 'medium').length * 3;
    penalty += issues.filter(i => i.severity === 'low').length * 1;
  }
  return Math.max(0, Math.min(100, 100 - penalty));
}

function buildScoreSummary(score: number, grade: ScoreGrade, critical: number, high: number, bonuses: string[]): string {
  const parts: string[] = [];

  if (score >= 90) {
    parts.push('Excellent backend health.');
  } else if (score >= 75) {
    parts.push('Good backend with minor issues to address.');
  } else if (score >= 60) {
    parts.push('Moderate issues detected that need attention.');
  } else if (score >= 40) {
    parts.push('Significant problems found. Immediate action recommended.');
  } else {
    parts.push('Critical backend health issues. Requires urgent remediation.');
  }

  if (critical > 0) parts.push(`${critical} critical issue${critical > 1 ? 's' : ''} detected.`);
  if (high > 0) parts.push(`${high} high-severity issue${high > 1 ? 's' : ''} found.`);
  if (bonuses.length > 0) parts.push(`Bonus: ${bonuses.slice(0, 3).join(', ')}.`);

  return parts.join(' ');
}
