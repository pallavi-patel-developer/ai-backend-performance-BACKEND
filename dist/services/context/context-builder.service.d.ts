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
import { ScanContext } from '../ai/providers/ai-provider.interface';
import { CodeAnalysisResult } from '../scanner/zip-analyzer.service';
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
export declare function buildScanContext(input: ContextBuildInput): ScanContext;
