"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchAndAnalyzeGithubRepo = fetchAndAnalyzeGithubRepo;
const simple_git_1 = __importDefault(require("simple-git"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const os_1 = __importDefault(require("os"));
const zip_analyzer_service_1 = require("./zip-analyzer.service");
const adm_zip_1 = __importDefault(require("adm-zip"));
/**
 * GitHub Fetcher — clones a repo and analyzes it
 */
async function fetchAndAnalyzeGithubRepo(repoUrl, githubToken, onProgress) {
    const emit = (stage, pct) => onProgress?.(stage, pct);
    emit('cloning_repository', 5);
    // Normalize URL and inject token if provided
    let cloneUrl = repoUrl;
    if (githubToken && cloneUrl.startsWith('https://github.com')) {
        cloneUrl = cloneUrl.replace('https://', `https://${githubToken}@`);
    }
    const repoName = repoUrl.split('/').pop()?.replace('.git', '') || 'repo';
    const tmpDir = path_1.default.join(os_1.default.tmpdir(), `perfdoctor_github_${Date.now()}`);
    fs_1.default.mkdirSync(tmpDir, { recursive: true });
    try {
        const git = (0, simple_git_1.default)();
        await git.clone(cloneUrl, tmpDir, ['--depth', '1']); // Shallow clone for speed
        emit('zipping_for_analysis', 40);
        // Create a temporary ZIP from the cloned repo for the unified analyzer
        const zipPath = `${tmpDir}.zip`;
        const zip = new adm_zip_1.default();
        zip.addLocalFolder(tmpDir);
        zip.writeZip(zipPath);
        emit('analyzing_code', 50);
        const result = await (0, zip_analyzer_service_1.analyzeZip)(zipPath, (stage, pct) => {
            // Map ZIP analyzer progress to 50-100% range
            emit(stage, 50 + Math.floor(pct * 0.5));
        });
        // Cleanup
        try {
            fs_1.default.rmSync(tmpDir, { recursive: true });
            fs_1.default.unlinkSync(zipPath);
        }
        catch { /* ignore */ }
        return { ...result, repoName };
    }
    catch (err) {
        // Cleanup on error
        try {
            fs_1.default.rmSync(tmpDir, { recursive: true });
        }
        catch { /* ignore */ }
        throw new Error(`Failed to clone repository: ${err.message}`);
    }
}
