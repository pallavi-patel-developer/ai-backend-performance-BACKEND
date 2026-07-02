"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.scanProjectStructure = scanProjectStructure;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.cache', 'tmp', '.turbo']);
/**
 * Scans the folder structure of a backend project
 * Detects architecture patterns, missing layers, and structural issues
 */
function scanProjectStructure(projectDir) {
    const detectedFiles = {
        routes: [],
        controllers: [],
        services: [],
        middlewares: [],
        models: [],
        repositories: [],
        dtos: [],
        configs: [],
        dockerFiles: [],
        envFiles: [],
        testFiles: [],
    };
    let totalFiles = 0;
    let totalFolders = 0;
    let maxDepth = 0;
    // ── Walk directory tree ──────────────────────────────────────────────────
    function walk(dir, depth) {
        if (depth > maxDepth)
            maxDepth = depth;
        let entries;
        try {
            entries = fs_1.default.readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (SKIP_DIRS.has(entry.name))
                continue;
            const fullPath = path_1.default.join(dir, entry.name);
            const relPath = path_1.default.relative(projectDir, fullPath);
            const nameLower = entry.name.toLowerCase();
            if (entry.isDirectory()) {
                totalFolders++;
                walk(fullPath, depth + 1);
            }
            else {
                totalFiles++;
                // Route files
                if (/\.(routes?|router)\.(ts|js)$/.test(nameLower) || nameLower.includes('route')) {
                    detectedFiles.routes.push(relPath);
                }
                // Controller files
                if (/\.controller\.(ts|js)$/.test(nameLower) || nameLower.includes('controller')) {
                    detectedFiles.controllers.push(relPath);
                }
                // Service files
                if (/\.service\.(ts|js)$/.test(nameLower) || nameLower.includes('service')) {
                    detectedFiles.services.push(relPath);
                }
                // Middleware files
                if (/\.middleware\.(ts|js)$/.test(nameLower) || nameLower.includes('middleware')) {
                    detectedFiles.middlewares.push(relPath);
                }
                // Model files
                if (/\.(model|schema|entity)\.(ts|js)$/.test(nameLower) || nameLower.includes('model')) {
                    detectedFiles.models.push(relPath);
                }
                // Repository files
                if (/\.repository\.(ts|js)$/.test(nameLower) || nameLower.includes('repository') || nameLower.includes('repo')) {
                    detectedFiles.repositories.push(relPath);
                }
                // DTO files
                if (/\.dto\.(ts|js)$/.test(nameLower) || nameLower.includes('.dto.')) {
                    detectedFiles.dtos.push(relPath);
                }
                // Config files
                if (nameLower === 'package.json' ||
                    nameLower === 'tsconfig.json' ||
                    /\.(config|conf)\.(ts|js|json)$/.test(nameLower) ||
                    nameLower.includes('config.')) {
                    detectedFiles.configs.push(relPath);
                }
                // Docker files
                if (nameLower === 'dockerfile' || nameLower === 'docker-compose.yml' || nameLower === 'docker-compose.yaml') {
                    detectedFiles.dockerFiles.push(relPath);
                }
                // Env files
                if (nameLower.startsWith('.env')) {
                    detectedFiles.envFiles.push(relPath);
                }
                // Test files
                if (/\.(test|spec)\.(ts|js)$/.test(nameLower) || nameLower.includes('__tests__')) {
                    detectedFiles.testFiles.push(relPath);
                }
            }
        }
    }
    walk(projectDir, 0);
    // ── Detect architecture pattern ──────────────────────────────────────────
    const hasControllers = detectedFiles.controllers.length > 0;
    const hasServices = detectedFiles.services.length > 0;
    const hasModels = detectedFiles.models.length > 0;
    const hasRepositories = detectedFiles.repositories.length > 0;
    const hasDtos = detectedFiles.dtos.length > 0;
    let detectedPattern = 'Unknown';
    if (hasControllers && hasServices && hasModels && hasRepositories) {
        detectedPattern = 'DDD'; // Domain-Driven Design
    }
    else if (hasControllers && hasServices && hasModels) {
        detectedPattern = 'Layered'; // Service-Repository pattern
    }
    else if (hasControllers && hasServices) {
        detectedPattern = 'MVC'; // Model-View-Controller
    }
    else {
        // Check for feature-based (folders named by feature)
        try {
            const srcPath = findSrcDir(projectDir);
            if (srcPath) {
                const srcEntries = fs_1.default.readdirSync(srcPath, { withFileTypes: true });
                const featureFolders = srcEntries.filter(e => e.isDirectory() &&
                    !SKIP_DIRS.has(e.name) &&
                    !['routes', 'controllers', 'services', 'models', 'middleware', 'utils', 'config', 'helpers', 'types'].includes(e.name));
                if (featureFolders.length >= 2) {
                    detectedPattern = 'Feature-based';
                }
            }
        }
        catch { /* ignore */ }
        if (detectedPattern === 'Unknown') {
            detectedPattern = totalFolders < 5 ? 'Flat' : 'Unknown';
        }
    }
    // ── Build layers summary ─────────────────────────────────────────────────
    const layers = [
        { name: 'Routes', exists: detectedFiles.routes.length > 0, files: detectedFiles.routes.slice(0, 5) },
        { name: 'Controllers', exists: hasControllers, files: detectedFiles.controllers.slice(0, 5) },
        { name: 'Services', exists: hasServices, files: detectedFiles.services.slice(0, 5) },
        { name: 'Models', exists: hasModels, files: detectedFiles.models.slice(0, 5) },
        { name: 'Middleware', exists: detectedFiles.middlewares.length > 0, files: detectedFiles.middlewares.slice(0, 5) },
        { name: 'Repositories', exists: hasRepositories, files: detectedFiles.repositories.slice(0, 5) },
        { name: 'DTOs', exists: hasDtos, files: detectedFiles.dtos.slice(0, 5) },
        { name: 'Config', exists: detectedFiles.configs.length > 0, files: detectedFiles.configs.slice(0, 5) },
    ];
    // ── Project stats ────────────────────────────────────────────────────────
    const projectStats = {
        totalFiles,
        totalFolders,
        maxDepth,
        hasTypeScript: detectedFiles.configs.some(f => f.includes('tsconfig')),
        hasDocker: detectedFiles.dockerFiles.length > 0,
        hasTests: detectedFiles.testFiles.length > 0,
        hasEnvFile: detectedFiles.envFiles.length > 0,
        hasCiCd: checkCiCd(projectDir),
        hasReadme: checkReadme(projectDir),
    };
    // ── Detect architecture issues ───────────────────────────────────────────
    const architectureIssues = [];
    if (!hasServices && hasControllers) {
        architectureIssues.push({
            title: 'Business Logic Likely in Controllers',
            description: 'No service layer detected. Controllers are likely handling both HTTP concerns and business logic, violating the Single Responsibility Principle.',
            severity: 'high',
            recommendation: 'Create a services/ layer. Move business logic from controllers into service classes/functions. Controllers should only handle request/response.',
        });
    }
    if (!hasModels && (hasControllers || hasServices)) {
        architectureIssues.push({
            title: 'No Data Models Detected',
            description: 'No model, schema, or entity files found. Data structures may be scattered inline across the codebase, making it hard to enforce consistency.',
            severity: 'medium',
            recommendation: 'Create a models/ or entities/ folder with typed interfaces or ORM schemas for all database collections/tables.',
        });
    }
    if (!projectStats.hasTests) {
        architectureIssues.push({
            title: 'No Test Files Found',
            description: 'No unit or integration tests detected (.test.ts, .spec.ts). Untested code is a reliability risk — bugs reach production undetected.',
            severity: 'high',
            recommendation: 'Add Jest or Vitest. Start with unit tests for service layer functions. Aim for >70% coverage on business logic.',
        });
    }
    if (!projectStats.hasDocker) {
        architectureIssues.push({
            title: 'No Docker Configuration Found',
            description: 'No Dockerfile or docker-compose.yml detected. Without containerization, environment differences between dev, staging, and production can cause unexpected bugs.',
            severity: 'medium',
            recommendation: 'Add a Dockerfile and docker-compose.yml for local development. This ensures consistent environments across your team.',
        });
    }
    if (!projectStats.hasEnvFile) {
        architectureIssues.push({
            title: 'No .env File Found',
            description: 'No .env configuration file detected. Secrets may be hardcoded directly in source files.',
            severity: 'high',
            recommendation: 'Create a .env file for local development and a .env.example with variable names (no real values) committed to the repository.',
        });
    }
    if (!projectStats.hasCiCd) {
        architectureIssues.push({
            title: 'No CI/CD Pipeline Detected',
            description: 'No GitHub Actions, GitLab CI, or CircleCI configuration found. Without CI/CD, deployments are manual and error-prone.',
            severity: 'medium',
            recommendation: 'Add a GitHub Actions workflow (.github/workflows/ci.yml) for automated testing and deployment.',
        });
    }
    if (!projectStats.hasReadme) {
        architectureIssues.push({
            title: 'No README Found',
            description: 'No README.md file in the project root. New developers cannot understand how to set up and run the project.',
            severity: 'low',
            recommendation: 'Add a README.md with: project description, setup instructions, environment variables, and API documentation.',
        });
    }
    if (detectedFiles.routes.length > 20) {
        architectureIssues.push({
            title: 'Large Number of Routes Detected',
            description: `${detectedFiles.routes.length} route files found. This may indicate a monolithic structure that would benefit from module separation or microservices.`,
            severity: 'info',
            recommendation: 'Consider grouping routes by domain/feature and using router.use() for modular organization. Each major feature should have its own router.',
        });
    }
    if (maxDepth > 8) {
        architectureIssues.push({
            title: 'Very Deep Directory Nesting',
            description: `Project has ${maxDepth} levels of nesting. Deep nesting makes navigation difficult and import paths fragile.`,
            severity: 'low',
            recommendation: 'Flatten the structure where possible. Use path aliases in tsconfig.json (e.g., @/services/*) to avoid long relative import paths.',
        });
    }
    return {
        detectedPattern,
        layers,
        detectedFiles,
        projectStats,
        architectureIssues,
    };
}
// ── Helpers ────────────────────────────────────────────────────────────────────
function findSrcDir(projectDir) {
    const srcPath = path_1.default.join(projectDir, 'src');
    if (fs_1.default.existsSync(srcPath))
        return srcPath;
    // Check one level deep
    try {
        const entries = fs_1.default.readdirSync(projectDir, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) {
                const nested = path_1.default.join(projectDir, entry.name, 'src');
                if (fs_1.default.existsSync(nested))
                    return nested;
            }
        }
    }
    catch { /* ignore */ }
    return null;
}
function checkCiCd(projectDir) {
    const ciPaths = [
        '.github/workflows',
        '.gitlab-ci.yml',
        '.circleci/config.yml',
        'Jenkinsfile',
        '.travis.yml',
        'bitbucket-pipelines.yml',
        'azure-pipelines.yml',
    ];
    for (const ciPath of ciPaths) {
        const full = path_1.default.join(projectDir, ciPath);
        if (fs_1.default.existsSync(full))
            return true;
        // Also check one level up (in case of wrapper folder from ZIP)
        try {
            const entries = fs_1.default.readdirSync(projectDir, { withFileTypes: true });
            for (const entry of entries) {
                if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) {
                    if (fs_1.default.existsSync(path_1.default.join(projectDir, entry.name, ciPath)))
                        return true;
                }
            }
        }
        catch { /* ignore */ }
    }
    return false;
}
function checkReadme(projectDir) {
    const readmePaths = ['README.md', 'README.txt', 'README', 'readme.md'];
    for (const p of readmePaths) {
        if (fs_1.default.existsSync(path_1.default.join(projectDir, p)))
            return true;
    }
    // Check one level deep
    try {
        const entries = fs_1.default.readdirSync(projectDir, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) {
                for (const p of readmePaths) {
                    if (fs_1.default.existsSync(path_1.default.join(projectDir, entry.name, p)))
                        return true;
                }
            }
        }
    }
    catch { /* ignore */ }
    return false;
}
