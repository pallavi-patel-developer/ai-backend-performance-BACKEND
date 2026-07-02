"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.scanDependencies = scanDependencies;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
// ─── Known Vulnerable Packages (static CVE list) ──────────────────────────────
// These are well-known packages that have had critical CVEs
const KNOWN_VULNERABLE = {
    'lodash': { severity: 'high', reason: 'Prototype pollution vulnerability (CVE-2019-10744). Use lodash >= 4.17.21.', fixedIn: '4.17.21' },
    'minimist': { severity: 'high', reason: 'Prototype pollution (CVE-2021-44906). Upgrade to >= 1.2.6.', fixedIn: '1.2.6' },
    'node-fetch': { severity: 'high', reason: 'Exposure of sensitive information (CVE-2022-0235) in versions < 2.6.7.', fixedIn: '2.6.7' },
    'axios': { severity: 'medium', reason: 'SSRF vulnerability in versions < 0.21.2 (CVE-2021-3749). Keep updated.', fixedIn: '0.21.2' },
    'moment': { severity: 'medium', reason: 'ReDoS vulnerability (CVE-2022-31129). Migrate to date-fns or dayjs.' },
    'jsonwebtoken': { severity: 'high', reason: 'Improper JWT signing (CVE-2022-23529) in versions < 9.0.0.', fixedIn: '9.0.0' },
    'express': { severity: 'medium', reason: 'Open redirect vulnerability fixed in 4.19.2+. Keep updated.', fixedIn: '4.19.2' },
    'qs': { severity: 'high', reason: 'Prototype pollution (CVE-2022-24999) in versions < 6.10.3.', fixedIn: '6.10.3' },
    'semver': { severity: 'high', reason: 'ReDoS vulnerability (CVE-2022-25883) in versions < 5.7.2 / 6.3.1 / 7.5.2.', fixedIn: '7.5.2' },
    'got': { severity: 'medium', reason: 'Open redirect vulnerability (CVE-2022-33987) in got < 12.1.0.', fixedIn: '12.1.0' },
    'multer': { severity: 'medium', reason: 'Denial of service vulnerability. Use multer >= 1.4.4-lts.1 or v2+.', fixedIn: '2.0.0' },
    'xml2js': { severity: 'medium', reason: 'Prototype pollution (CVE-2023-0842). Use xml2js >= 0.5.0.', fixedIn: '0.5.0' },
    'sharp': { severity: 'low', reason: 'Occasional security patches. Always keep sharp updated.' },
    'socket.io': { severity: 'medium', reason: 'ReDoS and credential exposure in older versions. Use >= 4.6.1.', fixedIn: '4.6.1' },
};
// ─── Heavy / Unnecessary Packages ─────────────────────────────────────────────
const HEAVY_PACKAGES = {
    'moment': { size: '~300KB', alternative: 'dayjs (~2KB) or date-fns (~13KB)', reason: 'Moment.js is a legacy project. Massive bundle size and mutable API.' },
    'lodash': { size: '~70KB', alternative: 'Native ES6+ methods or lodash-es for tree-shaking', reason: 'Modern JavaScript has most lodash features built-in. Import specific functions instead of the full library.' },
    'underscore': { size: '~60KB', alternative: 'Native ES6+ or lodash-es', reason: 'Superseded by lodash and modern JavaScript.' },
    'request': { size: '~1.5MB', alternative: 'axios, node-fetch, or native fetch (Node 18+)', reason: 'The `request` package is deprecated and no longer maintained.' },
    'bluebird': { size: '~80KB', alternative: 'Native Promises (Node.js has had them since v4)', reason: 'Native Promises are now as fast as Bluebird. No need for an additional library.' },
    'async': { size: '~25KB', alternative: 'Native async/await', reason: 'The `async` library is redundant — use async/await instead.' },
    'colors': { size: '~15KB', alternative: 'chalk or kleur', reason: 'The colors package was compromised in 2022 (supply chain attack). Switch to chalk.' },
    'faker': { size: '~5MB', alternative: '@faker-js/faker', reason: 'Use the maintained fork @faker-js/faker instead of the abandoned faker package.' },
    'node-uuid': { size: '~10KB', alternative: 'crypto.randomUUID() (native) or uuid v9+', reason: 'node-uuid is deprecated. Use Node.js built-in crypto.randomUUID().' },
    'body-parser': { size: '~10KB', alternative: 'express.json() / express.urlencoded() (built-in since Express 4.16)', reason: 'body-parser is now bundled with Express. Remove it as a separate dependency.' },
    'helmet': { size: 'acceptable', alternative: undefined, reason: 'Keep helmet — it is lightweight and critical for security headers.' }, // not flagged
};
// ─── Deprecated / Unmaintained Packages ───────────────────────────────────────
const DEPRECATED_PACKAGES = {
    'request': { alternative: 'axios or native fetch', reason: '`request` was deprecated in 2020 and has known security issues.' },
    'node-uuid': { alternative: 'crypto.randomUUID()', reason: '`node-uuid` is deprecated. Use native crypto.randomUUID().' },
    'faker': { alternative: '@faker-js/faker', reason: 'The original `faker` package was deleted by its author. Use @faker-js/faker.' },
    'colors': { alternative: 'chalk or kleur', reason: '`colors` was deliberately sabotaged (v1.4.44). Use chalk instead.' },
    'csurf': { alternative: 'csrf-csrf or @csrf/express', reason: '`csurf` is deprecated and no longer maintained.' },
    'mocha-phantomjs': { alternative: 'Jest or Vitest', reason: 'PhantomJS is deprecated. Use modern testing frameworks.' },
    'uglify-js': { alternative: 'esbuild or terser', reason: 'Consider esbuild or terser for faster minification.' },
    'grunt': { alternative: 'vite, esbuild, or npm scripts', reason: 'Grunt is largely obsolete. Modern build tools are significantly faster.' },
    'bower': { alternative: 'npm or yarn', reason: 'Bower is deprecated. Use npm/yarn for dependency management.' },
    'coffee-script': { alternative: 'TypeScript', reason: 'CoffeeScript is unmaintained. Migrate to TypeScript.' },
};
// ─── Duplicate Functionality Detection ────────────────────────────────────────
const DUPLICATE_GROUPS = [
    {
        packages: ['axios', 'node-fetch', 'request', 'got', 'superagent', 'ky'],
        purpose: 'HTTP client',
        recommendation: 'Pick one HTTP client. Prefer axios (most popular) or native fetch (Node 18+).',
    },
    {
        packages: ['moment', 'dayjs', 'date-fns', 'luxon', 'date-fns-tz'],
        purpose: 'date/time manipulation',
        recommendation: 'Pick one date library. dayjs is the most lightweight drop-in replacement for moment.',
    },
    {
        packages: ['uuid', 'node-uuid', 'nanoid', 'cuid', 'cuid2'],
        purpose: 'ID generation',
        recommendation: 'Use crypto.randomUUID() (native in Node 14.17+) or stick to one library.',
    },
    {
        packages: ['bcrypt', 'bcryptjs', 'argon2', 'scrypt'],
        purpose: 'password hashing',
        recommendation: 'Use only one password hashing library. argon2 is recommended over bcrypt for new projects.',
    },
    {
        packages: ['joi', 'zod', 'yup', 'class-validator', 'ajv'],
        purpose: 'data validation',
        recommendation: 'Use only one validation library. Zod is recommended for TypeScript projects.',
    },
    {
        packages: ['winston', 'pino', 'bunyan', 'log4js', 'morgan'],
        purpose: 'logging',
        recommendation: 'Use only one logger. Pino is the fastest; Winston is the most feature-rich.',
    },
];
/**
 * Scans package.json for dependency issues
 * Pure rule-based — no network calls, fast and offline-safe
 */
function scanDependencies(projectDir) {
    const issues = [];
    const packageJsonPath = findPackageJson(projectDir);
    if (!packageJsonPath) {
        return {
            packageCount: 0,
            devPackageCount: 0,
            outdatedCount: 0,
            vulnerableCount: 0,
            heavyCount: 0,
            issues: [],
            detectedPackages: [],
        };
    }
    let pkg;
    try {
        pkg = JSON.parse(fs_1.default.readFileSync(packageJsonPath, 'utf-8'));
    }
    catch {
        return {
            packageCount: 0,
            devPackageCount: 0,
            outdatedCount: 0,
            vulnerableCount: 0,
            heavyCount: 0,
            issues: [],
            detectedPackages: [],
        };
    }
    const deps = pkg.dependencies || {};
    const devDeps = pkg.devDependencies || {};
    const allDeps = { ...deps, ...devDeps };
    const allDepNames = Object.keys(allDeps);
    let outdatedCount = 0;
    let vulnerableCount = 0;
    let heavyCount = 0;
    // ── 1. Check for known vulnerabilities ─────────────────────────────────────
    for (const [pkgName, info] of Object.entries(KNOWN_VULNERABLE)) {
        if (allDeps[pkgName] !== undefined) {
            issues.push({
                title: `Vulnerable Package: ${pkgName}`,
                description: info.reason,
                category: 'dependency',
                severity: info.severity,
                packageName: pkgName,
                currentVersion: allDeps[pkgName],
                recommendedAction: info.fixedIn
                    ? `Upgrade to ${pkgName}@${info.fixedIn} or later`
                    : `Replace ${pkgName} with a secure alternative`,
                estimatedImprovementPct: 0,
            });
            vulnerableCount++;
        }
    }
    // ── 2. Check for deprecated / abandoned packages ───────────────────────────
    for (const [pkgName, info] of Object.entries(DEPRECATED_PACKAGES)) {
        if (allDeps[pkgName] !== undefined && !issues.some(i => i.packageName === pkgName)) {
            issues.push({
                title: `Deprecated Package: ${pkgName}`,
                description: info.reason,
                category: 'dependency',
                severity: 'high',
                packageName: pkgName,
                currentVersion: allDeps[pkgName],
                recommendedAction: `Replace with: ${info.alternative}`,
                estimatedImprovementPct: 5,
            });
            outdatedCount++;
        }
    }
    // ── 3. Check for heavy packages ────────────────────────────────────────────
    for (const [pkgName, info] of Object.entries(HEAVY_PACKAGES)) {
        if (pkgName === 'helmet')
            continue; // explicitly not flagged
        if (allDeps[pkgName] !== undefined) {
            issues.push({
                title: `Heavy Package: ${pkgName} (${info.size})`,
                description: info.reason,
                category: 'dependency',
                severity: 'medium',
                packageName: pkgName,
                currentVersion: allDeps[pkgName],
                recommendedAction: info.alternative
                    ? `Replace with: ${info.alternative}`
                    : 'Consider removing this package',
                estimatedImprovementPct: 10,
            });
            heavyCount++;
        }
    }
    // ── 4. Check for duplicate functionality ───────────────────────────────────
    for (const group of DUPLICATE_GROUPS) {
        const found = group.packages.filter(p => allDeps[p] !== undefined);
        if (found.length > 1) {
            issues.push({
                title: `Duplicate ${group.purpose} Libraries Detected`,
                description: `Found ${found.length} libraries for ${group.purpose}: ${found.join(', ')}. This increases bundle size and creates inconsistency.`,
                category: 'dependency',
                severity: 'medium',
                packageName: found.join(', '),
                recommendedAction: group.recommendation,
                estimatedImprovementPct: 5,
            });
        }
    }
    // ── 5. Check for missing critical dependencies ─────────────────────────────
    const hasExpress = allDeps['express'] || allDeps['fastify'] || allDeps['koa'];
    const hasLogger = allDeps['winston'] || allDeps['pino'] || allDeps['bunyan'];
    const hasValidation = allDeps['zod'] || allDeps['joi'] || allDeps['yup'] || allDeps['class-validator'];
    const hasRateLimiter = allDeps['express-rate-limit'] || allDeps['rate-limiter-flexible'] || allDeps['@nestjs/throttler'];
    const hasHelmet = allDeps['helmet'];
    if (hasExpress && !hasLogger) {
        issues.push({
            title: 'No Structured Logger Found',
            description: 'No structured logging library detected (Winston, Pino, Bunyan). Using console.log() in production is unreliable — logs are not structured, searchable, or level-controlled.',
            category: 'dependency',
            severity: 'medium',
            packageName: 'logger',
            recommendedAction: 'Install pino (fastest) or winston (most popular): npm install pino',
            estimatedImprovementPct: 5,
        });
    }
    if (hasExpress && !hasValidation) {
        issues.push({
            title: 'No Input Validation Library Found',
            description: 'No input validation library detected (Zod, Joi, Yup). Without validation, your API accepts any input, leading to data corruption and security vulnerabilities.',
            category: 'dependency',
            severity: 'high',
            packageName: 'validation',
            recommendedAction: 'Install zod: npm install zod (recommended for TypeScript projects)',
            estimatedImprovementPct: 0,
        });
    }
    if (hasExpress && !hasRateLimiter) {
        issues.push({
            title: 'No Rate Limiter Installed',
            description: 'No rate limiting library found. Without rate limiting, your API is vulnerable to brute force attacks and denial of service.',
            category: 'dependency',
            severity: 'high',
            packageName: 'rate-limiter',
            recommendedAction: 'Install express-rate-limit: npm install express-rate-limit',
            estimatedImprovementPct: 0,
        });
    }
    if (hasExpress && !hasHelmet) {
        issues.push({
            title: 'Helmet Security Middleware Not Found',
            description: 'Helmet is not installed. It sets important security HTTP headers (CSP, HSTS, X-Frame-Options, etc.) with a single line of code.',
            category: 'dependency',
            severity: 'high',
            packageName: 'helmet',
            recommendedAction: 'Install helmet: npm install helmet',
            estimatedImprovementPct: 0,
        });
    }
    // ── 6. Check for dev dependencies in production dependencies ───────────────
    const devOnlyPatterns = ['nodemon', 'ts-node', 'jest', 'mocha', 'vitest', 'eslint', 'prettier', '@types/'];
    for (const depName of Object.keys(deps)) {
        if (devOnlyPatterns.some(p => depName.startsWith(p))) {
            issues.push({
                title: `Dev Tool in Production Dependencies: ${depName}`,
                description: `"${depName}" is a development tool but is listed in "dependencies" instead of "devDependencies". This increases production bundle size unnecessarily.`,
                category: 'dependency',
                severity: 'low',
                packageName: depName,
                recommendedAction: `Move ${depName} to devDependencies: npm install --save-dev ${depName}`,
                estimatedImprovementPct: 2,
            });
        }
    }
    return {
        packageCount: Object.keys(deps).length,
        devPackageCount: Object.keys(devDeps).length,
        outdatedCount,
        vulnerableCount,
        heavyCount,
        issues,
        detectedPackages: allDepNames,
    };
}
function findPackageJson(dir) {
    // Check direct path first
    const direct = path_1.default.join(dir, 'package.json');
    if (fs_1.default.existsSync(direct))
        return direct;
    // Traverse one level deep (in case ZIP has a wrapper folder)
    try {
        const entries = fs_1.default.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== '.git') {
                const nested = path_1.default.join(dir, entry.name, 'package.json');
                if (fs_1.default.existsSync(nested))
                    return nested;
            }
        }
    }
    catch { /* ignore */ }
    return null;
}
