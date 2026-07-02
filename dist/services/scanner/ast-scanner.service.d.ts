/**
 * AST-Based Code Scanner
 *
 * Primary scanner for deep code analysis.
 * Uses the TypeScript Compiler API (already a transitive dependency).
 *
 * Detects issues that regex CANNOT:
 *   - Large functions (> 50 lines)
 *   - High cyclomatic complexity (> 10)
 *   - Deep nesting (> 4 levels)
 *   - Huge classes / fat controllers (> 300 lines)
 *   - Missing await on async calls
 *   - Promise anti-patterns
 *   - Unnecessary new Promise() wrapper
 *   - Multiple return types (inconsistent response shapes)
 *   - Circular import detection (graph-based)
 */
export interface ASTIssue {
    title: string;
    description: string;
    category: 'code_quality' | 'cpu' | 'memory' | 'architecture' | 'security';
    severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
    filePath: string;
    lineNumber?: number;
    codeSnippet?: string;
    estimatedImprovementPct: number;
    detectedBy: 'ast';
}
export interface ASTScanResult {
    issues: ASTIssue[];
    filesAnalyzed: number;
    totalFunctions: number;
    avgFunctionLength: number;
    avgCyclomaticComplexity: number;
    circularImports: string[][];
}
/**
 * Analyze a list of TypeScript/JavaScript files using the TypeScript Compiler API.
 */
export declare function analyzeFilesWithAST(filePaths: string[]): ASTScanResult;
/**
 * Convenience wrapper: analyze all files in a directory.
 */
export declare function analyzeDirectoryWithAST(dir: string): ASTScanResult;
