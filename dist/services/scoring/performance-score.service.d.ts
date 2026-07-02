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
/**
 * Calculates a deterministic performance score from scan results.
 * This is the single source of truth for the score — AI does not generate it.
 */
export declare function calculatePerformanceScore(params: {
    issues: DetectedIssue[];
    security?: SecurityCheck;
    latencies?: LatencyResult[];
    hasTests?: boolean;
    hasDocker?: boolean;
    hasCiCd?: boolean;
    hasInputValidation?: boolean;
    hasStructuredLogger?: boolean;
}): PerformanceScoreResult;
