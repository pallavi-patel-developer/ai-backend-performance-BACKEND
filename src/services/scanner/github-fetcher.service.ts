import simpleGit from 'simple-git';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { analyzeZip, CodeAnalysisResult } from './zip-analyzer.service';
import AdmZip from 'adm-zip';

/**
 * GitHub Fetcher — clones a repo and analyzes it
 */
export async function fetchAndAnalyzeGithubRepo(
  repoUrl: string,
  githubToken?: string,
  onProgress?: (stage: string, pct: number) => void
): Promise<CodeAnalysisResult & { repoName: string }> {
  const emit = (stage: string, pct: number) => onProgress?.(stage, pct);

  emit('cloning_repository', 5);

  // Normalize URL and inject token if provided
  let cloneUrl = repoUrl;
  if (githubToken && cloneUrl.startsWith('https://github.com')) {
    cloneUrl = cloneUrl.replace('https://', `https://${githubToken}@`);
  }

  const repoName = repoUrl.split('/').pop()?.replace('.git', '') || 'repo';
  const tmpDir = path.join(os.tmpdir(), `perfdoctor_github_${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  try {
    const git = simpleGit();
    await git.clone(cloneUrl, tmpDir, ['--depth', '1']); // Shallow clone for speed

    emit('zipping_for_analysis', 40);

    // Create a temporary ZIP from the cloned repo for the unified analyzer
    const zipPath = `${tmpDir}.zip`;
    const zip = new AdmZip();
    zip.addLocalFolder(tmpDir);
    zip.writeZip(zipPath);

    emit('analyzing_code', 50);

    const result = await analyzeZip(zipPath, (stage, pct) => {
      // Map ZIP analyzer progress to 50-100% range
      emit(stage, 50 + Math.floor(pct * 0.5));
    });

    // Cleanup
    try {
      fs.rmSync(tmpDir, { recursive: true });
      fs.unlinkSync(zipPath);
    } catch { /* ignore */ }

    return { ...result, repoName };
  } catch (err: any) {
    // Cleanup on error
    try { fs.rmSync(tmpDir, { recursive: true }); } catch { /* ignore */ }
    throw new Error(`Failed to clone repository: ${err.message}`);
  }
}
