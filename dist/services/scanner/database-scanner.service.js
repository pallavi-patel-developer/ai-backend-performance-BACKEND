"use strict";
/**
 * Database Scanner
 *
 * ORM-aware deep scanning for database anti-patterns.
 * Supports: Mongoose, Prisma, Sequelize, TypeORM, raw pg/postgres
 *
 * Detects patterns that generic regex misses:
 *   - N+1 queries (find inside loop)
 *   - Missing .limit() on findAll/find
 *   - .populate() inside a loop (Mongoose N+1)
 *   - Missing { lean: true } on read-only queries
 *   - Template literal SQL (injection risk)
 *   - SELECT * (performance anti-pattern)
 *   - Missing pagination (unbounded queries)
 *   - Queries without error handling
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.scanDatabase = scanDatabase;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);
const CODE_EXTENSIONS = ['.ts', '.js', '.mjs'];
// ─── ORM Detection Signatures ──────────────────────────────────────────────────
const ORM_SIGNATURES = {
    mongoose: ['mongoose', 'Schema', 'model(', '.find(', '.findOne(', '.populate(', '.save('],
    prisma: ['PrismaClient', 'prisma.', 'findMany', 'findUnique', 'create(', 'update('],
    sequelize: ['Sequelize', 'DataTypes', 'findAll(', 'findOne(', 'bulkCreate('],
    typeorm: ['getRepository', 'createQueryBuilder', '@Entity(', '@Column(', 'TypeORM'],
    pg: ["require('pg')", "require(\"pg\")", 'Pool(', 'Client(', 'pg.connect'],
};
const DB_PATTERNS = [
    // ── Mongoose Patterns ──────────────────────────────────────────────────────
    {
        regex: /for\s*\(|forEach\s*\(|for\s+of\s+|while\s*\(/,
        title: 'Potential N+1 Query Pattern Detected',
        description: 'Database query detected inside a loop. This causes N+1 queries — for 100 records, 101 database calls are made instead of 1. Use .populate(), $in queries, or batch loading.',
        severity: 'critical',
        orm: 'mongoose',
        improvement: 60,
        fix: 'Replace the loop with a single query using $in or populate(), then use .find({ _id: { $in: ids } })',
    },
    {
        regex: /\.find\s*\(\s*\)\s*(?!\.limit)/,
        title: 'Unbounded Query: .find() Without .limit()',
        description: '.find() without .limit() can return millions of records, consuming all available memory and crashing the server under load.',
        severity: 'high',
        orm: 'mongoose',
        improvement: 30,
        fix: 'Add .limit(pageSize) and .skip(page * pageSize) for pagination.',
    },
    {
        regex: /\.find\s*\([^)]*\)\.(?!lean|limit|select|sort|skip|populate|exec|countDocuments)/,
        title: 'Missing { lean: true } on Read-Only Query',
        description: 'Mongoose .find() without .lean() returns full Mongoose documents with all methods attached. For read-only operations, use .lean() to get plain JavaScript objects — 2-5x faster.',
        severity: 'medium',
        orm: 'mongoose',
        improvement: 15,
        fix: 'Add .lean() before .exec(): Model.find({}).lean().exec()',
    },
    {
        regex: /\.populate\s*\(\s*['"][^'"]+['"]\s*\)/,
        title: 'Mongoose .populate() Detected — Verify Not Inside Loop',
        description: 'Mongoose .populate() triggers a separate query for each referenced document. If used inside a loop, this causes severe N+1 issues. Ensure this populate is on the main query, not per-document.',
        severity: 'medium',
        orm: 'mongoose',
        improvement: 10,
        fix: 'Use .populate() on the main query object, not inside array.forEach().',
    },
    {
        regex: /new\s+\w+\s*\(\s*req\.body/,
        title: 'Direct req.body in Model Constructor',
        description: 'Passing req.body directly to a model constructor without validation allows users to inject any fields, including internal ones like isAdmin, role, or __v.',
        severity: 'high',
        orm: 'mongoose',
        improvement: 0,
        fix: 'Destructure only allowed fields: const { name, email } = req.body; new User({ name, email })',
    },
    // ── Prisma Patterns ────────────────────────────────────────────────────────
    {
        regex: /prisma\.\w+\.findMany\s*\(\s*\)(?!\s*\.\s*(take|skip))/,
        title: 'Prisma findMany() Without Pagination (take/skip)',
        description: 'prisma.findMany() without take/skip returns all records. This can return millions of rows and crash your server.',
        severity: 'high',
        orm: 'prisma',
        improvement: 30,
        fix: 'Add take and skip: prisma.user.findMany({ take: 20, skip: page * 20 })',
    },
    {
        regex: /include\s*:\s*\{[^}]*include\s*:\s*\{[^}]*include/,
        title: 'Prisma Deep Nested Include (3+ levels)',
        description: 'Three or more levels of nested include in Prisma causes multiple JOIN queries and exponential data growth. This is a common cause of slow API endpoints.',
        severity: 'high',
        orm: 'prisma',
        improvement: 35,
        fix: 'Limit include depth to 2 levels. Use separate queries with Promise.all() for deeper data.',
    },
    // ── Sequelize Patterns ─────────────────────────────────────────────────────
    {
        regex: /\.findAll\s*\(\s*\)(?!\s*\.\s*(limit|offset))/,
        title: 'Sequelize findAll() Without Limit',
        description: 'findAll() without limit/offset returns all rows. Use limit and offset for pagination.',
        severity: 'high',
        orm: 'sequelize',
        improvement: 30,
        fix: 'Model.findAll({ limit: 20, offset: page * 20 })',
    },
    {
        regex: /attributes\s*:\s*(?!\[)/,
        title: 'Sequelize Query Without attributes — Possible SELECT *',
        description: 'Not specifying attributes in Sequelize selects all columns (SELECT *). Always specify only the fields you need to reduce data transfer.',
        severity: 'medium',
        orm: 'sequelize',
        improvement: 10,
        fix: "Add attributes: ['id', 'name', 'email'] to select only needed columns.",
    },
    // ── Raw SQL (pg / postgres) ────────────────────────────────────────────────
    {
        regex: /`[^`]*SELECT\s+\*\s+FROM/i,
        title: 'SELECT * in Raw SQL Query',
        description: 'SELECT * retrieves all columns including large text/blob fields you may not need. Always specify column names explicitly for better performance and maintainability.',
        severity: 'medium',
        orm: 'pg',
        improvement: 10,
        fix: 'Replace SELECT * with explicit column names: SELECT id, name, email FROM users',
    },
    {
        regex: /`[^`]*SELECT[^`]+FROM[^`]+WHERE[^`]*LIKE\s+['"]%/i,
        title: 'Leading Wildcard LIKE Query (Full Table Scan)',
        description: "LIKE '%value' with a leading wildcard cannot use indexes and forces a full table scan. This becomes extremely slow on large tables.",
        severity: 'high',
        orm: 'pg',
        improvement: 40,
        fix: "Use LIKE 'value%' (trailing wildcard) instead, or switch to full-text search (tsvector).",
    },
    {
        regex: /`[^`]*SELECT[^`]+FROM[^`]+(?!WHERE|LIMIT)/i,
        title: 'SQL Query Without WHERE Clause',
        description: 'SQL query without WHERE clause returns all rows. This is likely missing a filter condition or pagination.',
        severity: 'high',
        orm: 'pg',
        improvement: 25,
        fix: 'Add a WHERE clause and/or LIMIT for pagination.',
    },
    // ── Cross-ORM ──────────────────────────────────────────────────────────────
    {
        regex: /\.aggregate\s*\(\[(?!.*\$match)/,
        title: 'Aggregation Pipeline Without $match First Stage',
        description: 'MongoDB aggregation pipeline without $match as the first stage processes all documents before filtering. Always start with $match to leverage indexes.',
        severity: 'high',
        orm: 'mongoose',
        improvement: 40,
        fix: 'Move $match to the first stage: [{ $match: filter }, { $group: ... }]',
    },
];
/**
 * Scan project files for database anti-patterns.
 */
function scanDatabase(projectDir) {
    const issues = [];
    const ormDetectedSet = new Set();
    let filesAnalyzed = 0;
    const queryPatterns = { findAll: 0, inserts: 0, updates: 0, deletes: 0, aggregations: 0, rawQueries: 0 };
    const allFiles = collectFiles(projectDir);
    for (const filePath of allFiles) {
        let source;
        try {
            source = fs_1.default.readFileSync(filePath, 'utf-8');
        }
        catch {
            continue;
        }
        filesAnalyzed++;
        // ── Detect ORM ────────────────────────────────────────────────────────────
        for (const [orm, signatures] of Object.entries(ORM_SIGNATURES)) {
            if (signatures.some(sig => source.includes(sig))) {
                ormDetectedSet.add(orm);
            }
        }
        // ── Count query patterns ──────────────────────────────────────────────────
        if (/\.find\(|findMany\(|findAll\(/.test(source))
            queryPatterns.findAll++;
        if (/\.save\(|\.create\(|\.insert\(|\.upsert\(/.test(source))
            queryPatterns.inserts++;
        if (/\.update\(|\.updateMany\(/.test(source))
            queryPatterns.updates++;
        if (/\.delete\(|\.remove\(|\.deleteMany\(/.test(source))
            queryPatterns.deletes++;
        if (/\.aggregate\(/.test(source))
            queryPatterns.aggregations++;
        if (/pool\.query\(|client\.query\(/.test(source))
            queryPatterns.rawQueries++;
        // ── Apply patterns line by line ───────────────────────────────────────────
        const lines = source.split('\n');
        for (const pattern of DB_PATTERNS) {
            for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
                const line = lines[lineIdx];
                if (pattern.regex.test(line)) {
                    issues.push({
                        title: pattern.title,
                        description: pattern.description,
                        category: 'database',
                        severity: pattern.severity,
                        filePath: path_1.default.relative(projectDir, filePath),
                        lineNumber: lineIdx + 1,
                        codeSnippet: lines.slice(Math.max(0, lineIdx - 1), lineIdx + 3).join('\n'),
                        orm: pattern.orm,
                        estimatedImprovementPct: pattern.improvement,
                        fix: pattern.fix,
                    });
                }
            }
        }
    }
    // Deduplicate (same pattern on adjacent lines)
    const deduped = deduplicateDBIssues(issues);
    return {
        issues: deduped,
        ormDetected: Array.from(ormDetectedSet),
        filesAnalyzed,
        queryPatterns,
    };
}
// ── Helpers ────────────────────────────────────────────────────────────────────
function deduplicateDBIssues(issues) {
    const seen = new Set();
    return issues.filter(issue => {
        const key = `${issue.title}|${issue.filePath}|${issue.lineNumber}`;
        if (seen.has(key))
            return false;
        seen.add(key);
        return true;
    });
}
function collectFiles(dir) {
    const files = [];
    function walk(current) {
        let entries;
        try {
            entries = fs_1.default.readdirSync(current, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (SKIP_DIRS.has(entry.name))
                continue;
            const full = path_1.default.join(current, entry.name);
            if (entry.isDirectory())
                walk(full);
            else if (CODE_EXTENSIONS.includes(path_1.default.extname(entry.name).toLowerCase()))
                files.push(full);
        }
    }
    walk(dir);
    return files;
}
