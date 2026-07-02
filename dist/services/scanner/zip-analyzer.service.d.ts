import { StructureScanResult } from './structure-scanner.service';
import { DependencyScanResult } from './dependency-scanner.service';
export interface DetectedIssue {
    title: string;
    description: string;
    category: 'database' | 'api' | 'memory' | 'cpu' | 'security' | 'code_quality' | 'architecture';
    severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
    filePath: string;
    lineNumber?: number;
    codeSnippet?: string;
    estimatedImprovementPct: number;
}
export interface CodeAnalysisResult {
    detectedStack: string[];
    filesAnalyzed: number;
    totalLines: number;
    issues: DetectedIssue[];
    complexityScore: number;
    /** Populated by structure-scanner — real filesystem walk results */
    structureScan?: StructureScanResult;
    /** Populated by dependency-scanner — real package.json analysis */
    dependencyScan?: DependencyScanResult;
}
/**
 * ZIP Analyzer — extracts and statically analyzes a backend ZIP file
 */
export declare function analyzeZip(zipFilePath: string, onProgress?: (stage: string, pct: number) => void): Promise<CodeAnalysisResult>;
