import AdmZip from 'adm-zip';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { scanDependencies, DependencyScanResult } from './dependency-scanner.service';
import { scanProjectStructure, StructureScanResult } from './structure-scanner.service';
import { analyzeDirectoryWithAST, ASTScanResult } from './ast-scanner.service';
import { scanDatabase, DatabaseScanResult } from './database-scanner.service';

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
  // Enhanced scanner results
  dependencyScan?: DependencyScanResult;
  structureScan?: StructureScanResult;
  astScan?: ASTScanResult;
  databaseScan?: DatabaseScanResult;
}

export type { DependencyScanResult, StructureScanResult, ASTScanResult, DatabaseScanResult };

// ─── Anti-pattern detection rules ─────────────────────────────────────────
const PATTERNS = [
  // Database patterns
  {
    regex: /for\s*\(|forEach|\.map\(|while\s*\(/,
    followedBy: /\.(find|findOne|query|execute|select)\(/,
    title: 'N+1 Query Pattern Detected',
    description: 'Database query found inside a loop. This creates N+1 queries that severely impact performance. Use batch queries or eager loading instead.',
    category: 'database' as const,
    severity: 'critical' as const,
    improvement: 60,
  },
  {
    regex: /SELECT\s+\*/i,
    title: 'SELECT * Usage (Over-fetching)',
    description: 'Using SELECT * fetches all columns. Specify only the columns you need to reduce data transfer.',
    category: 'database' as const,
    severity: 'medium' as const,
    improvement: 20,
  },
  {
    regex: /\.find\(\s*\)(?!\s*\.limit)/,
    title: 'Unbounded Database Query (No Limit/Pagination)',
    description: 'Query without LIMIT can return millions of rows. Always paginate results.',
    category: 'database' as const,
    severity: 'high' as const,
    improvement: 40,
  },
  // CPU/Async patterns
  {
    regex: /bcrypt\.hashSync|bcrypt\.compareSync|crypto\.pbkdf2Sync|fs\.readFileSync|fs\.writeFileSync/,
    title: 'Synchronous Blocking Operation in Async Context',
    description: 'Synchronous crypto/file operations block the Node.js event loop. Use the async equivalents (bcrypt.hash, fs.promises.readFile).',
    category: 'cpu' as const,
    severity: 'critical' as const,
    improvement: 40,
  },
  {
    regex: /JSON\.parse|JSON\.stringify/,
    followedBy: /\[|\{.*\{.*\{/,
    title: 'Heavy JSON Processing in Hot Path',
    description: 'Deep JSON parsing/stringifying of large objects can block the event loop.',
    category: 'cpu' as const,
    severity: 'medium' as const,
    improvement: 15,
  },
  // Memory patterns
  {
    regex: /setInterval\(|setTimeout\(/,
    title: 'Potential Timer/Memory Leak',
    description: 'Intervals and timeouts not cleared can cause memory leaks. Store the reference and clear on cleanup.',
    category: 'memory' as const,
    severity: 'medium' as const,
    improvement: 10,
  },
  {
    regex: /global\.|process\.env\.\w+\s*=/,
    title: 'Global Variable Mutation',
    description: 'Writing to global scope accumulates memory over time.',
    category: 'memory' as const,
    severity: 'high' as const,
    improvement: 20,
  },
  // Security patterns
  {
    regex: /password|secret|api_key|apikey|token/i,
    followedBy: /=\s*['"][^'"]{6,}/i,
    title: 'Hardcoded Secret Detected',
    description: 'Sensitive values like passwords/API keys are hardcoded. Move to environment variables immediately.',
    category: 'security' as const,
    severity: 'critical' as const,
    improvement: 0,
  },
  {
    regex: /eval\(|Function\(|new Function/,
    title: 'Dangerous eval() Usage',
    description: 'eval() executes arbitrary code and is a major security risk (Code Injection). Refactor to eliminate this.',
    category: 'security' as const,
    severity: 'critical' as const,
    improvement: 0,
  },
  {
    regex: /req\.(body|query|params)\.\w+\s*(?:without|directly)\s*(?:validation|sanitization)?/,
    title: 'Unvalidated User Input',
    description: 'Request data used without validation. Always validate with Zod, Joi, or similar.',
    category: 'security' as const,
    severity: 'high' as const,
    improvement: 0,
  },
  // Code quality
  {
    regex: /} catch\s*\(\s*\w*\s*\)\s*\{?\s*\}/,
    title: 'Empty Catch Block (Silent Error)',
    description: 'Empty catch blocks swallow errors silently. Always log or handle errors properly.',
    category: 'code_quality' as const,
    severity: 'high' as const,
    improvement: 5,
  },
  {
    regex: /console\.log\(|console\.error\(/,
    title: 'console.log in Production Code',
    description: 'console.log statements in production leak information and impact performance. Use a proper logger (Winston, Pino).',
    category: 'code_quality' as const,
    severity: 'low' as const,
    improvement: 5,
  },
  // Architecture
  {
    regex: /app\.listen|server\.listen/,
    title: 'Missing Graceful Shutdown Handler',
    description: 'Server starts but no SIGTERM/SIGINT handler found. Without graceful shutdown, in-flight requests are dropped on deploy.',
    category: 'architecture' as const,
    severity: 'high' as const,
    improvement: 10,
  },

  // ── EXPANDED SECURITY PATTERNS ──────────────────────────────────────────
  {
    regex: /jwt\.sign\s*\(.*,\s*['"](?:secret|password|1234|test|dev|jwt|key|mysecret|changeme|abc123)['"]\s*[,)]/i,
    title: 'Weak or Hardcoded JWT Secret',
    description: 'JWT is signed with a weak or hardcoded secret string. Attackers can forge tokens and gain unauthorized access to any account.',
    category: 'security' as const,
    severity: 'critical' as const,
    improvement: 0,
  },
  {
    regex: /jwt\.sign\s*\([^)]*\)(?!.*expiresIn)/,
    title: 'JWT Token Without Expiry',
    description: 'jwt.sign() called without expiresIn option. Tokens never expire, making stolen tokens permanently valid.',
    category: 'security' as const,
    severity: 'high' as const,
    improvement: 0,
  },
  {
    regex: /require\s*\(\s*'child_process'\s*\)|import.*child_process/,
    title: 'child_process Module Usage',
    description: 'Direct use of child_process (exec, spawn, execSync) can lead to command injection vulnerabilities if any input is user-controlled.',
    category: 'security' as const,
    severity: 'high' as const,
    improvement: 0,
  },
  {
    regex: /exec\s*\(`[^`]*\$\{(?:req\.|request\.)/,
    title: 'Command Injection Risk',
    description: 'User-controlled input (req.body/req.query) interpolated into exec() or shell command. Critical command injection vulnerability.',
    category: 'security' as const,
    severity: 'critical' as const,
    improvement: 0,
  },
  {
    regex: /`[^`]*SELECT[^`]*\$\{|`[^`]*INSERT[^`]*\$\{|`[^`]*UPDATE[^`]*\$\{|`[^`]*DELETE[^`]*\$\{/i,
    title: 'SQL Injection Risk (Template Literal in Query)',
    description: 'User input may be directly interpolated into an SQL query using template literals. This is a critical SQL injection vulnerability.',
    category: 'security' as const,
    severity: 'critical' as const,
    improvement: 0,
  },
  {
    regex: /res\.json\s*\(\s*process\.env/,
    title: 'Environment Variable Leaked in Response',
    description: 'process.env is being sent directly in a JSON response. This may expose API keys, database credentials, or other secrets to clients.',
    category: 'security' as const,
    severity: 'critical' as const,
    improvement: 0,
  },
  {
    regex: /router\.(get|post|put|patch|delete)\s*\([^,]+,\s*(?!.*auth|.*middleware|.*guard|.*verify).*async/,
    title: 'Potentially Unprotected Route',
    description: 'Route handler detected without an obvious authentication middleware. Ensure all sensitive endpoints require authentication.',
    category: 'security' as const,
    severity: 'medium' as const,
    improvement: 0,
  },
  {
    regex: /mongoose\.set\s*\(\s*['"]debug['"]/,
    title: 'Mongoose Debug Mode Enabled',
    description: 'mongoose.set("debug", true) logs all queries including sensitive data to console. Should be disabled in production.',
    category: 'security' as const,
    severity: 'medium' as const,
    improvement: 0,
  },

  // ── ADDITIONAL PERFORMANCE PATTERNS ────────────────────────────────────
  {
    regex: /await\s+(?:Promise\.all|Promise\.allSettled)\s*\(\s*\w+\.map/,
    title: 'Good: Parallel Async Operations Detected',
    description: 'Promise.all with .map() is correctly used for parallel operations. No issue here.',
    category: 'code_quality' as const,
    severity: 'info' as const,
    improvement: 0,
  },
  {
    regex: /for\s*\(.*\)\s*\{[^}]*await\s+/,
    title: 'Sequential Await Inside Loop (Performance Issue)',
    description: 'await is used inside a for loop, causing operations to run sequentially. Use Promise.all() with .map() to run them in parallel.',
    category: 'cpu' as const,
    severity: 'high' as const,
    improvement: 40,
  },
  {
    regex: /\.sort\s*\(\s*\)\.(?:reverse|filter|map)/,
    title: 'Chained Array Operations Without Early Filter',
    description: 'Filtering after sorting wastes CPU cycles. Always filter first to reduce the dataset, then sort the smaller result.',
    category: 'cpu' as const,
    severity: 'low' as const,
    improvement: 5,
  },
];

const SUPPORTED_EXTENSIONS = ['.ts', '.js', '.mjs', '.cjs'];
const BACKEND_DIRS = ['src', 'lib', 'controllers', 'routes', 'services', 'models', 'middleware', 'api', 'utils'];

/**
 * ZIP Analyzer — extracts and statically analyzes a backend ZIP file.
 * Now integrates: Static Code Scanner + Dependency Scanner + Structure Scanner.
 */
export async function analyzeZip(
  zipFilePath: string,
  onProgress?: (stage: string, pct: number) => void
): Promise<CodeAnalysisResult> {
  const emit = (stage: string, pct: number) => onProgress?.(stage, pct);

  emit('extracting_zip', 10);

  // Extract to temp directory
  const tmpDir = path.join(os.tmpdir(), `perfdoctor_${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const zip = new AdmZip(zipFilePath);
  zip.extractAllTo(tmpDir, true);

  emit('detecting_stack', 20);

  // Detect tech stack
  const detectedStack: string[] = [];
  const packageJsonPath = findFile(tmpDir, 'package.json');
  if (packageJsonPath) {
    const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    if (deps.express) detectedStack.push('Express.js');
    if (deps.fastify) detectedStack.push('Fastify');
    if (deps.koa) detectedStack.push('Koa');
    if (deps.mongoose || deps.mongodb) detectedStack.push('MongoDB');
    if (deps.pg || deps.postgres || deps.sequelize || deps.typeorm) detectedStack.push('PostgreSQL');
    if (deps.prisma) detectedStack.push('Prisma');
    if (deps.redis || deps.ioredis) detectedStack.push('Redis');
    if (deps.graphql) detectedStack.push('GraphQL');
    if (deps.typescript) detectedStack.push('TypeScript');
    if (deps.jest || deps.vitest || deps.mocha) detectedStack.push('Testing');
  }

  emit('scanning_files', 40);

  // Collect all backend source files
  const allFiles = collectFiles(tmpDir);
  const issues: DetectedIssue[] = [];
  let totalLines = 0;
  let filesAnalyzed = 0;

  emit('analyzing_patterns', 55);

  // Analyze each file
  for (const filePath of allFiles) {
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      const lines = content.split('\n');
      totalLines += lines.length;
      filesAnalyzed++;

      const relPath = path.relative(tmpDir, filePath);

      // Check each line against patterns
      for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
        const line = lines[lineIdx];
        const context = lines.slice(Math.max(0, lineIdx - 2), lineIdx + 5).join('\n');

        for (const pattern of PATTERNS) {
          if (pattern.regex.test(line)) {
            // Check if followedBy pattern exists in context
            if (pattern.followedBy && !pattern.followedBy.test(context)) continue;

            issues.push({
              title: pattern.title,
              description: pattern.description,
              category: pattern.category,
              severity: pattern.severity,
              filePath: relPath,
              lineNumber: lineIdx + 1,
              codeSnippet: line.trim().substring(0, 200),
              estimatedImprovementPct: pattern.improvement,
            });
            break; // Don't report same pattern multiple times on same line
          }
        }
      }
    } catch { /* skip unreadable files */ }
  }

  emit('scanning_dependencies', 70);

  // ── Run Dependency Scanner ───────────────────────────────────────────────
  let dependencyScan: DependencyScanResult | undefined;
  try {
    dependencyScan = scanDependencies(tmpDir);
    // Merge dependency issues into the main issues list
    if (dependencyScan.issues.length > 0) {
      for (const depIssue of dependencyScan.issues) {
        issues.push({
          title: depIssue.title,
          description: depIssue.description,
          category: 'architecture', // map dependency issues to architecture category
          severity: depIssue.severity === 'info' ? 'info' : depIssue.severity,
          filePath: 'package.json',
          estimatedImprovementPct: depIssue.estimatedImprovementPct,
        });
      }
    }
  } catch (err: any) {
    console.warn('[ZIP Analyzer] Dependency scan failed:', err.message);
  }

  emit('scanning_structure', 82);

  // ── Run Structure Scanner ────────────────────────────────────────────────
  let structureScan: StructureScanResult | undefined;
  try {
    structureScan = scanProjectStructure(tmpDir);
    // Merge architecture issues into the main issues list
    if (structureScan.architectureIssues.length > 0) {
      for (const archIssue of structureScan.architectureIssues) {
        issues.push({
          title: archIssue.title,
          description: archIssue.description,
          category: 'architecture',
          severity: archIssue.severity === 'info' ? 'info' : archIssue.severity,
          filePath: 'project structure',
          estimatedImprovementPct: 0,
        });
      }
    }
  } catch (err: any) {
    console.warn('[ZIP Analyzer] Structure scan failed:', err.message);
  }

  emit('scanning_ast', 88);

  // ── Run AST Scanner ──────────────────────────────────────────────────────
  let astScan: ASTScanResult | undefined;
  try {
    astScan = analyzeDirectoryWithAST(tmpDir);
    if (astScan.issues.length > 0) {
      for (const astIssue of astScan.issues) {
        issues.push({
          title: astIssue.title,
          description: astIssue.description,
          category: astIssue.category,
          severity: astIssue.severity === 'info' ? 'info' : astIssue.severity,
          filePath: astIssue.filePath,
          lineNumber: astIssue.lineNumber,
          codeSnippet: astIssue.codeSnippet,
          estimatedImprovementPct: astIssue.estimatedImprovementPct,
        });
      }
    }
  } catch (err: any) {
    console.warn('[ZIP Analyzer] AST scan failed:', err.message);
  }

  emit('scanning_database', 95);

  // ── Run Database Scanner ─────────────────────────────────────────────────
  let databaseScan: DatabaseScanResult | undefined;
  try {
    databaseScan = scanDatabase(tmpDir);
    if (databaseScan.issues.length > 0) {
      for (const dbIssue of databaseScan.issues) {
        issues.push({
          title: dbIssue.title,
          description: dbIssue.description,
          category: dbIssue.category,
          severity: dbIssue.severity === 'info' ? 'info' : dbIssue.severity,
          filePath: dbIssue.filePath,
          lineNumber: dbIssue.lineNumber,
          codeSnippet: dbIssue.codeSnippet,
          estimatedImprovementPct: dbIssue.estimatedImprovementPct,
        });
      }
    }
  } catch (err: any) {
    console.warn('[ZIP Analyzer] Database scan failed:', err.message);
  }

  // ── Calculate complexity score (0-100, higher = worse) ──────────────────
  const criticalCount = issues.filter(i => i.severity === 'critical').length;
  const highCount = issues.filter(i => i.severity === 'high').length;
  const complexityScore = Math.min(100, criticalCount * 20 + highCount * 10 + issues.length * 2);

  emit('complete', 100);

  // Cleanup temp dir
  try { fs.rmSync(tmpDir, { recursive: true }); } catch { /* ignore */ }

  return { detectedStack, filesAnalyzed, totalLines, issues, complexityScore, dependencyScan, structureScan, astScan, databaseScan };
}

function collectFiles(dir: string): string[] {
  const results: string[] = [];
  const skip = ['node_modules', '.git', 'dist', 'build', '.next', 'coverage'];

  function traverse(currentDir: string) {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(currentDir, { withFileTypes: true }); }
    catch { return; }

    for (const entry of entries) {
      if (skip.includes(entry.name)) continue;
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) traverse(fullPath);
      else if (SUPPORTED_EXTENSIONS.includes(path.extname(entry.name))) results.push(fullPath);
    }
  }

  traverse(dir);
  return results;
}

function findFile(dir: string, filename: string): string | null {
  const results: string[] = [];
  function traverse(d: string) {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); }
    catch { return; }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const fp = path.join(d, e.name);
      if (e.isDirectory()) traverse(fp);
      else if (e.name === filename) results.push(fp);
    }
  }
  traverse(dir);
  return results[0] || null;
}
