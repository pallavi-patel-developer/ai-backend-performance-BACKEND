import { CodeAnalysisResult } from './zip-analyzer.service';
/**
 * GitHub Fetcher — clones a repo and analyzes it
 */
export declare function fetchAndAnalyzeGithubRepo(repoUrl: string, githubToken?: string, onProgress?: (stage: string, pct: number) => void): Promise<CodeAnalysisResult & {
    repoName: string;
}>;
