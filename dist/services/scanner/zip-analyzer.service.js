"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.analyzeZip = analyzeZip;
const adm_zip_1 = __importDefault(require("adm-zip"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const os_1 = __importDefault(require("os"));
const ast_scanner_service_1 = require("./ast-scanner.service");
const structure_scanner_service_1 = require("./structure-scanner.service");
const dependency_scanner_service_1 = require("./dependency-scanner.service");
const database_scanner_service_1 = require("./database-scanner.service");
// ─── Anti-pattern detection rules ─────────────────────────────────────────
const PATTERNS = [
    // Database patterns
    {
        regex: /for\s*\(|forEach|\.map\(|while\s*\(/,
        followedBy: /\.(find|findOne|query|execute|select)\(/,
        title: 'N+1 Query Pattern Detected',
        description: 'Database query found inside a loop. This creates N+1 queries that severely impact performance. Use batch queries or eager loading instead.',
        category: 'database',
        severity: 'critical',
        improvement: 60,
    },
    {
        regex: /SELECT\s+\*/i,
        title: 'SELECT * Usage (Over-fetching)',
        description: 'Using SELECT * fetches all columns. Specify only the columns you need to reduce data transfer.',
        category: 'database',
        severity: 'medium',
        improvement: 20,
    },
    {
        regex: /\.find\(\s*\)(?!\s*\.limit)/,
        title: 'Unbounded Database Query (No Limit/Pagination)',
        description: 'Query without LIMIT can return millions of rows. Always paginate results.',
        category: 'database',
        severity: 'high',
        improvement: 40,
    },
    // CPU/Async patterns
    {
        regex: /bcrypt\.hashSync|bcrypt\.compareSync|crypto\.pbkdf2Sync|fs\.readFileSync|fs\.writeFileSync/,
        title: 'Synchronous Blocking Operation in Async Context',
        description: 'Synchronous crypto/file operations block the Node.js event loop. Use the async equivalents (bcrypt.hash, fs.promises.readFile).',
        category: 'cpu',
        severity: 'critical',
        improvement: 40,
    },
    {
        regex: /JSON\.parse|JSON\.stringify/,
        followedBy: /\[|\{.*\{.*\{/,
        title: 'Heavy JSON Processing in Hot Path',
        description: 'Deep JSON parsing/stringifying of large objects can block the event loop.',
        category: 'cpu',
        severity: 'medium',
        improvement: 15,
    },
    // Memory patterns
    {
        regex: /setInterval\(|setTimeout\(/,
        title: 'Potential Timer/Memory Leak',
        description: 'Intervals and timeouts not cleared can cause memory leaks. Store the reference and clear on cleanup.',
        category: 'memory',
        severity: 'medium',
        improvement: 10,
    },
    {
        regex: /global\.|process\.env\.\w+\s*=/,
        title: 'Global Variable Mutation',
        description: 'Writing to global scope accumulates memory over time.',
        category: 'memory',
        severity: 'high',
        improvement: 20,
    },
    // Security patterns
    {
        regex: /password|secret|api_key|apikey|token/i,
        followedBy: /=\s*['"][^'"]{6,}/i,
        title: 'Hardcoded Secret Detected',
        description: 'Sensitive values like passwords/API keys are hardcoded. Move to environment variables immediately.',
        category: 'security',
        severity: 'critical',
        improvement: 0,
    },
    {
        regex: /eval\(|Function\(|new Function/,
        title: 'Dangerous eval() Usage',
        description: 'eval() executes arbitrary code and is a major security risk (Code Injection). Refactor to eliminate this.',
        category: 'security',
        severity: 'critical',
        improvement: 0,
    },
    {
        regex: /req\.(body|query|params)\.\w+\s*(?:without|directly)\s*(?:validation|sanitization)?/,
        title: 'Unvalidated User Input',
        description: 'Request data used without validation. Always validate with Zod, Joi, or similar.',
        category: 'security',
        severity: 'high',
        improvement: 0,
    },
    // Code quality
    {
        regex: /} catch\s*\(\s*\w*\s*\)\s*\{?\s*\}/,
        title: 'Empty Catch Block (Silent Error)',
        description: 'Empty catch blocks swallow errors silently. Always log or handle errors properly.',
        category: 'code_quality',
        severity: 'high',
        improvement: 5,
    },
    {
        regex: /console\.log\(|console\.error\(/,
        title: 'console.log in Production Code',
        description: 'console.log statements in production leak information and impact performance. Use a proper logger (Winston, Pino).',
        category: 'code_quality',
        severity: 'low',
        improvement: 5,
    },
    // Architecture
    {
        regex: /app\.listen|server\.listen/,
        title: 'Missing Graceful Shutdown Handler',
        description: 'Server starts but no SIGTERM/SIGINT handler found. Without graceful shutdown, in-flight requests are dropped on deploy.',
        category: 'architecture',
        severity: 'high',
        improvement: 10,
    },
];
const SUPPORTED_EXTENSIONS = ['.ts', '.js', '.mjs', '.cjs'];
const BACKEND_DIRS = ['src', 'lib', 'controllers', 'routes', 'services', 'models', 'middleware', 'api', 'utils'];
/**
 * ZIP Analyzer — extracts and statically analyzes a backend ZIP file
 */
async function analyzeZip(zipFilePath, onProgress) {
    const emit = (stage, pct) => onProgress?.(stage, pct);
    emit('extracting_zip', 10);
    // Extract to temp directory
    const tmpDir = path_1.default.join(os_1.default.tmpdir(), `perfdoctor_${Date.now()}`);
    fs_1.default.mkdirSync(tmpDir, { recursive: true });
    const zip = new adm_zip_1.default(zipFilePath);
    zip.extractAllTo(tmpDir, true);
    emit('detecting_stack', 20);
    // Detect tech stack
    const detectedStack = [];
    const packageJsonPath = findFile(tmpDir, 'package.json');
    if (packageJsonPath) {
        const pkg = JSON.parse(fs_1.default.readFileSync(packageJsonPath, 'utf-8'));
        const deps = { ...pkg.dependencies, ...pkg.devDependencies };
        if (deps.express)
            detectedStack.push('Express.js');
        if (deps.fastify)
            detectedStack.push('Fastify');
        if (deps.koa)
            detectedStack.push('Koa');
        if (deps.mongoose || deps.mongodb)
            detectedStack.push('MongoDB');
        if (deps.pg || deps.postgres || deps.sequelize || deps.typeorm)
            detectedStack.push('PostgreSQL');
        if (deps.prisma)
            detectedStack.push('Prisma');
        if (deps.redis || deps.ioredis)
            detectedStack.push('Redis');
        if (deps.graphql)
            detectedStack.push('GraphQL');
        if (deps.typescript)
            detectedStack.push('TypeScript');
        if (deps.jest || deps.vitest || deps.mocha)
            detectedStack.push('Testing');
    }
    emit('scanning_files', 40);
    // Collect all backend source files
    const allFiles = collectFiles(tmpDir);
    const issues = [];
    let totalLines = 0;
    let filesAnalyzed = 0;
    emit('analyzing_patterns', 55);
    // Analyze each file
    for (const filePath of allFiles) {
        try {
            const content = fs_1.default.readFileSync(filePath, 'utf-8');
            const lines = content.split('\n');
            totalLines += lines.length;
            filesAnalyzed++;
            const relPath = path_1.default.relative(tmpDir, filePath);
            // Check each line against patterns
            for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
                const line = lines[lineIdx];
                // N+1 and similar patterns need a larger context window (30 lines)
                // to catch db calls deep inside loop bodies, not just immediately after the loop declaration
                const narrowContext = lines.slice(Math.max(0, lineIdx - 2), lineIdx + 5).join('\n');
                const wideContext = lines.slice(lineIdx, Math.min(lines.length, lineIdx + 30)).join('\n');
                for (const pattern of PATTERNS) {
                    if (pattern.regex.test(line)) {
                        // For patterns with followedBy: use wide (30-line) context window
                        // so we don't miss db calls that appear deep inside a loop body
                        if (pattern.followedBy && !pattern.followedBy.test(wideContext))
                            continue;
                        issues.push({
                            title: pattern.title,
                            description: pattern.description,
                            category: pattern.category,
                            severity: pattern.severity,
                            filePath: relPath,
                            lineNumber: lineIdx + 1,
                            codeSnippet: narrowContext.trim().substring(0, 200),
                            estimatedImprovementPct: pattern.improvement,
                        });
                        break; // Don't report same pattern multiple times on same line
                    }
                }
            }
        }
        catch { /* skip unreadable files */ }
    }
    emit('running_ast_scanner', 65);
    // ── Run AST scanner (TypeScript Compiler API) on extracted files ──────────
    const astResult = (0, ast_scanner_service_1.analyzeDirectoryWithAST)(tmpDir);
    // Merge AST issues into main issues list (deduplicated by title+file+line)
    const existingKeys = new Set(issues.map(i => `${i.title}|${i.filePath}|${i.lineNumber}`));
    for (const astIssue of astResult.issues) {
        const key = `${astIssue.title}|${astIssue.filePath}|${astIssue.lineNumber}`;
        if (!existingKeys.has(key)) {
            existingKeys.add(key);
            issues.push({
                title: astIssue.title,
                description: astIssue.description,
                category: astIssue.category, // all AST categories map directly to DetectedIssue categories
                severity: astIssue.severity,
                filePath: astIssue.filePath,
                lineNumber: astIssue.lineNumber,
                codeSnippet: astIssue.codeSnippet,
                estimatedImprovementPct: astIssue.estimatedImprovementPct,
            });
        }
    }
    emit('running_db_scanner', 72);
    // ── Run Database scanner ──────────────────────────────────────────────────
    const dbResult = (0, database_scanner_service_1.scanDatabase)(tmpDir);
    for (const dbIssue of dbResult.issues) {
        const key = `${dbIssue.title}|${dbIssue.filePath}|${dbIssue.lineNumber}`;
        if (!existingKeys.has(key)) {
            existingKeys.add(key);
            issues.push({
                title: dbIssue.title,
                description: dbIssue.description,
                category: 'database',
                severity: dbIssue.severity,
                filePath: dbIssue.filePath,
                lineNumber: dbIssue.lineNumber,
                codeSnippet: dbIssue.codeSnippet,
                estimatedImprovementPct: dbIssue.estimatedImprovementPct,
            });
        }
    }
    emit('scanning_structure', 80);
    // ── Run Structure scanner ─────────────────────────────────────────────────
    const structureScan = (0, structure_scanner_service_1.scanProjectStructure)(tmpDir);
    // Convert high-severity structure issues to DetectedIssue format
    for (const si of structureScan.architectureIssues) {
        if (si.severity === 'high' || si.severity === 'medium') {
            const key = `${si.title}|structure|0`;
            if (!existingKeys.has(key)) {
                existingKeys.add(key);
                issues.push({
                    title: si.title,
                    description: `${si.description} Recommendation: ${si.recommendation}`,
                    category: 'architecture',
                    severity: si.severity === 'high' ? 'high' : 'medium',
                    filePath: 'project-structure',
                    estimatedImprovementPct: 5,
                });
            }
        }
    }
    emit('scanning_dependencies', 88);
    // ── Run Dependency scanner ────────────────────────────────────────────────
    const dependencyScan = (0, dependency_scanner_service_1.scanDependencies)(tmpDir);
    for (const depIssue of dependencyScan.issues) {
        const key = `${depIssue.title}|${depIssue.packageName}|0`;
        if (!existingKeys.has(key)) {
            existingKeys.add(key);
            issues.push({
                title: depIssue.title,
                description: `${depIssue.description} Action: ${depIssue.recommendedAction}`,
                category: 'security',
                severity: depIssue.severity === 'critical' ? 'critical' : depIssue.severity === 'high' ? 'high' : 'medium',
                filePath: 'package.json',
                estimatedImprovementPct: depIssue.estimatedImprovementPct,
            });
        }
    }
    // ── Calculate complexity score (0-100, higher = worse) ────────────────────
    const criticalCount = issues.filter(i => i.severity === 'critical').length;
    const highCount = issues.filter(i => i.severity === 'high').length;
    const complexityScore = Math.min(100, criticalCount * 20 + highCount * 10 + issues.length * 2);
    emit('complete', 100);
    // Cleanup temp dir
    try {
        fs_1.default.rmSync(tmpDir, { recursive: true });
    }
    catch { /* ignore */ }
    return { detectedStack, filesAnalyzed, totalLines, issues, complexityScore, structureScan, dependencyScan };
}
function collectFiles(dir) {
    const results = [];
    const skip = ['node_modules', '.git', 'dist', 'build', '.next', 'coverage'];
    function traverse(currentDir) {
        let entries;
        try {
            entries = fs_1.default.readdirSync(currentDir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (skip.includes(entry.name))
                continue;
            const fullPath = path_1.default.join(currentDir, entry.name);
            if (entry.isDirectory())
                traverse(fullPath);
            else if (SUPPORTED_EXTENSIONS.includes(path_1.default.extname(entry.name)))
                results.push(fullPath);
        }
    }
    traverse(dir);
    return results;
}
function findFile(dir, filename) {
    const results = [];
    function traverse(d) {
        let entries;
        try {
            entries = fs_1.default.readdirSync(d, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const e of entries) {
            if (e.name === 'node_modules' || e.name === '.git')
                continue;
            const fp = path_1.default.join(d, e.name);
            if (e.isDirectory())
                traverse(fp);
            else if (e.name === filename)
                results.push(fp);
        }
    }
    traverse(dir);
    return results[0] || null;
}
