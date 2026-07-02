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
export interface DBIssue {
    title: string;
    description: string;
    category: 'database';
    severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
    filePath: string;
    lineNumber?: number;
    codeSnippet?: string;
    orm: 'mongoose' | 'prisma' | 'sequelize' | 'typeorm' | 'pg' | 'unknown';
    estimatedImprovementPct: number;
    fix?: string;
}
export interface DatabaseScanResult {
    issues: DBIssue[];
    ormDetected: string[];
    filesAnalyzed: number;
    queryPatterns: {
        findAll: number;
        inserts: number;
        updates: number;
        deletes: number;
        aggregations: number;
        rawQueries: number;
    };
}
/**
 * Scan project files for database anti-patterns.
 */
export declare function scanDatabase(projectDir: string): DatabaseScanResult;
