/**
 * Trend Comparison Engine
 *
 * Compares the current scan against the previous scan for the same project/URL.
 * Generates a diff of: new issues, resolved issues, metric deltas.
 * AI (Gemini) provides a human-readable trend summary.
 */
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
    trendSummary: string;
}
export declare const demoTrends: Map<string, ScanTrend>;
/**
 * Find the most recent previous scan for the same user + source.
 * Returns null if this is the first scan for this source.
 */
export declare function findPreviousScan(userId: string, sourceType: string, sourceValue: string, currentScanId: string): Promise<{
    id: string;
    score: number;
    issues: DetectedIssue[];
} | null>;
/**
 * Generate a trend comparison between two scans.
 */
export declare function generateScanTrend(params: {
    currentScanId: string;
    previousScanId: string;
    previousScore: number;
    currentScore: number;
    currentIssues: DetectedIssue[];
    previousIssues: DetectedIssue[];
    currentMetrics?: Record<string, number>;
    previousMetrics?: Record<string, number>;
}): Promise<ScanTrend>;
export declare function getTrendForScan(scanId: string): Promise<ScanTrend | null>;
