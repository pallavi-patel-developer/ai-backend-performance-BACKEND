export interface DependencyIssue {
    title: string;
    description: string;
    category: 'dependency';
    severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
    packageName: string;
    currentVersion?: string;
    recommendedAction: string;
    estimatedImprovementPct: number;
}
export interface DependencyScanResult {
    packageCount: number;
    devPackageCount: number;
    outdatedCount: number;
    vulnerableCount: number;
    heavyCount: number;
    issues: DependencyIssue[];
    detectedPackages: string[];
}
/**
 * Scans package.json for dependency issues
 * Pure rule-based — no network calls, fast and offline-safe
 */
export declare function scanDependencies(projectDir: string): DependencyScanResult;
