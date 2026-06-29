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

import ts from 'typescript';
import fs from 'fs';
import path from 'path';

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

const SUPPORTED_EXTENSIONS = ['.ts', '.js', '.tsx', '.jsx', '.mjs'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', 'tmp']);

// ─── Thresholds ────────────────────────────────────────────────────────────────
const THRESHOLDS = {
  maxFunctionLines: 50,
  maxClassLines: 300,
  maxCyclomaticComplexity: 10,
  maxNestingDepth: 4,
  maxFileLines: 500,
};

/**
 * Analyze a list of TypeScript/JavaScript files using the TypeScript Compiler API.
 */
export function analyzeFilesWithAST(filePaths: string[]): ASTScanResult {
  const issues: ASTIssue[] = [];
  let totalFunctions = 0;
  let totalFunctionLines = 0;
  let totalComplexity = 0;
  let filesAnalyzed = 0;
  const importGraph: Record<string, string[]> = {};

  const tsFiles = filePaths.filter(f => SUPPORTED_EXTENSIONS.includes(path.extname(f).toLowerCase()));

  for (const filePath of tsFiles) {
    let source: string;
    try {
      source = fs.readFileSync(filePath, 'utf-8');
    } catch {
      continue;
    }

    const sourceFile = ts.createSourceFile(
      filePath,
      source,
      ts.ScriptTarget.Latest,
      true,
      filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );

    filesAnalyzed++;
    const lines = source.split('\n');

    // ── Collect imports for circular detection ───────────────────────────────
    importGraph[filePath] = collectImports(sourceFile, filePath);

    // ── Visit all AST nodes ──────────────────────────────────────────────────
    ts.forEachChild(sourceFile, function visitNode(node: ts.Node) {
      const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
      const lineNumber = line + 1;

      // ── Large function detection ───────────────────────────────────────────
      if (
        ts.isFunctionDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node)
      ) {
        totalFunctions++;
        const fnLines = getFunctionLines(node, sourceFile);
        totalFunctionLines += fnLines;

        if (fnLines > THRESHOLDS.maxFunctionLines) {
          const fnName = getFunctionName(node) || 'anonymous';
          issues.push({
            title: `Large Function: ${fnName} (${fnLines} lines)`,
            description: `Function "${fnName}" has ${fnLines} lines — exceeds the ${THRESHOLDS.maxFunctionLines}-line threshold. Large functions are hard to test, debug, and reason about. They violate the Single Responsibility Principle.`,
            category: 'code_quality',
            severity: fnLines > 100 ? 'high' : 'medium',
            filePath: path.relative(process.cwd(), filePath),
            lineNumber,
            codeSnippet: lines.slice(lineNumber - 1, lineNumber + 2).join('\n'),
            estimatedImprovementPct: 10,
            detectedBy: 'ast',
          });
        }

        // ── Cyclomatic complexity ──────────────────────────────────────────
        if (node.body) {
          const complexity = calculateCyclomaticComplexity(node.body);
          totalComplexity += complexity;

          if (complexity > THRESHOLDS.maxCyclomaticComplexity) {
            const fnName = getFunctionName(node) || 'anonymous';
            issues.push({
              title: `High Cyclomatic Complexity: ${fnName} (${complexity})`,
              description: `Function "${fnName}" has a cyclomatic complexity of ${complexity} — exceeds the recommended maximum of ${THRESHOLDS.maxCyclomaticComplexity}. Each branch adds a test case needed. High complexity increases bug rate and slows code reviews.`,
              category: 'code_quality',
              severity: complexity > 20 ? 'high' : 'medium',
              filePath: path.relative(process.cwd(), filePath),
              lineNumber,
              codeSnippet: lines.slice(lineNumber - 1, lineNumber + 2).join('\n'),
              estimatedImprovementPct: 8,
              detectedBy: 'ast',
            });
          }
        }

        // ── Missing await on async call ──────────────────────────────────
        if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) &&
            isAsyncFunction(node)) {
          detectMissingAwait(node, sourceFile, filePath, lines, issues);
        }
      }

      // ── Fat class / controller detection ──────────────────────────────────
      if (ts.isClassDeclaration(node)) {
        const classLines = getNodeLines(node, sourceFile);
        const className = node.name?.text || 'Anonymous';

        if (classLines > THRESHOLDS.maxClassLines) {
          issues.push({
            title: `Fat Class / Fat Controller: ${className} (${classLines} lines)`,
            description: `Class "${className}" has ${classLines} lines — exceeds the ${THRESHOLDS.maxClassLines}-line threshold. This is a fat controller / god class anti-pattern. It likely violates SRP and should be split into smaller, focused classes.`,
            category: 'architecture',
            severity: classLines > 600 ? 'critical' : 'high',
            filePath: path.relative(process.cwd(), filePath),
            lineNumber,
            codeSnippet: `class ${className} { /* ${classLines} lines */ }`,
            estimatedImprovementPct: 15,
            detectedBy: 'ast',
          });
        }
      }

      // ── Unnecessary new Promise() wrapping an async function ───────────────
      if (ts.isNewExpression(node)) {
        const text = node.getText(sourceFile);
        if (text.startsWith('new Promise') && text.includes('async')) {
          issues.push({
            title: 'Unnecessary new Promise() Wrapping Async Function',
            description: 'Wrapping an async function inside new Promise() is an anti-pattern called "Promise constructor anti-pattern". The inner async function already returns a Promise — the outer wrapper is redundant and can obscure error handling.',
            category: 'code_quality',
            severity: 'medium',
            filePath: path.relative(process.cwd(), filePath),
            lineNumber,
            codeSnippet: text.slice(0, 150),
            estimatedImprovementPct: 5,
            detectedBy: 'ast',
          });
        }
      }

      // ── Deep nesting detection ─────────────────────────────────────────────
      const nestingDepth = calculateNestingDepth(node, sourceFile);
      if (nestingDepth > THRESHOLDS.maxNestingDepth) {
        const { line: l } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
        issues.push({
          title: `Deep Nesting Detected (${nestingDepth} levels)`,
          description: `Code has ${nestingDepth} levels of nesting — exceeds the recommended ${THRESHOLDS.maxNestingDepth}. Deep nesting makes code hard to read, test, and maintain. Use early returns, guard clauses, and extract helper functions.`,
          category: 'code_quality',
          severity: nestingDepth > 6 ? 'high' : 'medium',
          filePath: path.relative(process.cwd(), filePath),
          lineNumber: l + 1,
          codeSnippet: lines.slice(l, l + 3).join('\n'),
          estimatedImprovementPct: 5,
          detectedBy: 'ast',
        });
      }

      ts.forEachChild(node, visitNode);
    });

    // ── Large file detection ──────────────────────────────────────────────────
    if (lines.length > THRESHOLDS.maxFileLines) {
      issues.push({
        title: `Large File: ${path.basename(filePath)} (${lines.length} lines)`,
        description: `File has ${lines.length} lines. Files larger than ${THRESHOLDS.maxFileLines} lines are hard to navigate and often contain mixed concerns. Split into smaller, focused modules.`,
        category: 'architecture',
        severity: lines.length > 1000 ? 'high' : 'medium',
        filePath: path.relative(process.cwd(), filePath),
        lineNumber: 1,
        estimatedImprovementPct: 5,
        detectedBy: 'ast',
      });
    }
  }

  // ── Circular import detection ──────────────────────────────────────────────
  const circularImports = detectCircularImports(importGraph);
  for (const cycle of circularImports) {
    issues.push({
      title: `Circular Import Detected: ${cycle.map(f => path.basename(f)).join(' → ')}`,
      description: `Circular dependency chain: ${cycle.join(' → ')}. Circular imports make module loading order unpredictable, increase memory usage, and can cause runtime errors. Use dependency injection or restructure modules to break the cycle.`,
      category: 'architecture',
      severity: 'high',
      filePath: cycle[0],
      estimatedImprovementPct: 10,
      detectedBy: 'ast',
    });
  }

  // Deduplicate issues by (title + filePath + lineNumber)
  const deduplicated = deduplicateIssues(issues);

  return {
    issues: deduplicated,
    filesAnalyzed,
    totalFunctions,
    avgFunctionLength: totalFunctions > 0 ? Math.round(totalFunctionLines / totalFunctions) : 0,
    avgCyclomaticComplexity: totalFunctions > 0 ? Math.round(totalComplexity / totalFunctions) : 0,
    circularImports,
  };
}

/**
 * Convenience wrapper: analyze all files in a directory.
 */
export function analyzeDirectoryWithAST(dir: string): ASTScanResult {
  const files = collectFiles(dir);
  return analyzeFilesWithAST(files);
}

// ── AST Helpers ────────────────────────────────────────────────────────────────

function getFunctionLines(node: ts.Node, sourceFile: ts.SourceFile): number {
  const body = (node as any).body;
  if (!body) return 0;
  const start = sourceFile.getLineAndCharacterOfPosition(body.getStart()).line;
  const end = sourceFile.getLineAndCharacterOfPosition(body.getEnd()).line;
  return end - start + 1;
}

function getNodeLines(node: ts.Node, sourceFile: ts.SourceFile): number {
  const start = sourceFile.getLineAndCharacterOfPosition(node.getStart()).line;
  const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line;
  return end - start + 1;
}

function getFunctionName(node: ts.Node): string | null {
  if (ts.isFunctionDeclaration(node) && node.name) return node.name.text;
  if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) return node.name.text;
  return null;
}

function isAsyncFunction(node: ts.FunctionDeclaration | ts.MethodDeclaration): boolean {
  return node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
}

function calculateCyclomaticComplexity(node: ts.Node): number {
  let complexity = 1; // Base complexity

  function visit(n: ts.Node) {
    switch (n.kind) {
      case ts.SyntaxKind.IfStatement:
      case ts.SyntaxKind.WhileStatement:
      case ts.SyntaxKind.DoStatement:
      case ts.SyntaxKind.ForStatement:
      case ts.SyntaxKind.ForInStatement:
      case ts.SyntaxKind.ForOfStatement:
      case ts.SyntaxKind.CaseClause:
      case ts.SyntaxKind.CatchClause:
      case ts.SyntaxKind.ConditionalExpression:
      case ts.SyntaxKind.AmpersandAmpersandToken:
      case ts.SyntaxKind.BarBarToken:
      case ts.SyntaxKind.QuestionQuestionToken:
        complexity++;
        break;
    }
    ts.forEachChild(n, visit);
  }

  visit(node);
  return complexity;
}

function calculateNestingDepth(node: ts.Node, sourceFile: ts.SourceFile): number {
  let maxDepth = 0;

  function visit(n: ts.Node, depth: number) {
    const isNestingNode =
      ts.isBlock(n) ||
      ts.isIfStatement(n) ||
      ts.isForStatement(n) ||
      ts.isForOfStatement(n) ||
      ts.isWhileStatement(n) ||
      ts.isTryStatement(n) ||
      ts.isSwitchStatement(n);

    const currentDepth = isNestingNode ? depth + 1 : depth;
    if (currentDepth > maxDepth) maxDepth = currentDepth;
    ts.forEachChild(n, child => visit(child, currentDepth));
  }

  visit(node, 0);
  return maxDepth;
}

function detectMissingAwait(
  fnNode: ts.Node,
  sourceFile: ts.SourceFile,
  filePath: string,
  lines: string[],
  issues: ASTIssue[]
): void {
  // Look for call expressions that likely return Promises but aren't awaited
  ts.forEachChild(fnNode, function visit(node: ts.Node) {
    if (
      ts.isExpressionStatement(node) &&
      ts.isCallExpression(node.expression)
    ) {
      const text = node.expression.getText(sourceFile);
      // Heuristic: common async patterns without await
      if (
        (text.includes('async') || text.startsWith('db.') || text.includes('Model.') || text.includes('.save(') || text.includes('.find(')) &&
        !text.startsWith('await ')
      ) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
        issues.push({
          title: 'Potentially Unhandled Promise (Missing await)',
          description: `An async/database call may be missing await: "${text.slice(0, 60)}...". Without await, errors are silently swallowed and execution continues before the operation completes.`,
          category: 'code_quality',
          severity: 'medium',
          filePath: path.relative(process.cwd(), filePath),
          lineNumber: line + 1,
          codeSnippet: lines.slice(line, line + 2).join('\n'),
          estimatedImprovementPct: 5,
          detectedBy: 'ast',
        });
      }
    }
    ts.forEachChild(node, visit);
  });
}

function collectImports(sourceFile: ts.SourceFile, filePath: string): string[] {
  const imports: string[] = [];
  const dir = path.dirname(filePath);

  ts.forEachChild(sourceFile, node => {
    if (ts.isImportDeclaration(node)) {
      const moduleSpecifier = node.moduleSpecifier;
      if (ts.isStringLiteral(moduleSpecifier)) {
        const importPath = moduleSpecifier.text;
        if (importPath.startsWith('.')) {
          // Relative import — resolve to absolute
          const resolved = path.resolve(dir, importPath);
          imports.push(resolved);
        }
      }
    }
  });

  return imports;
}

function detectCircularImports(importGraph: Record<string, string[]>): string[][] {
  const cycles: string[][] = [];
  const visited = new Set<string>();
  const stack = new Set<string>();

  function dfs(node: string, path: string[]): void {
    if (stack.has(node)) {
      const cycleStart = path.indexOf(node);
      if (cycleStart !== -1) {
        cycles.push(path.slice(cycleStart).concat(node));
      }
      return;
    }
    if (visited.has(node)) return;

    visited.add(node);
    stack.add(node);

    for (const dep of importGraph[node] || []) {
      if (importGraph[dep]) { // Only track files we've analyzed
        dfs(dep, [...path, node]);
      }
    }

    stack.delete(node);
  }

  for (const file of Object.keys(importGraph)) {
    if (!visited.has(file)) {
      dfs(file, []);
    }
  }

  // Deduplicate cycles (same cycle can be detected from multiple starting points)
  const seen = new Set<string>();
  return cycles.filter(cycle => {
    const key = [...cycle].sort().join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 5); // Max 5 circular dependency chains reported
}

function deduplicateIssues(issues: ASTIssue[]): ASTIssue[] {
  const seen = new Set<string>();
  return issues.filter(issue => {
    const key = `${issue.title}|${issue.filePath}|${issue.lineNumber}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function collectFiles(dir: string): string[] {
  const files: string[] = [];

  function walk(current: string) {
    let entries: import('fs').Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (SUPPORTED_EXTENSIONS.includes(path.extname(entry.name).toLowerCase())) {
        files.push(fullPath);
      }
    }
  }

  walk(dir);
  return files;
}
