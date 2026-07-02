export interface StructureLayer {
    name: string;
    exists: boolean;
    files: string[];
}
export interface StructureScanResult {
    detectedPattern: 'MVC' | 'DDD' | 'Feature-based' | 'Layered' | 'Flat' | 'Unknown';
    layers: StructureLayer[];
    detectedFiles: {
        routes: string[];
        controllers: string[];
        services: string[];
        middlewares: string[];
        models: string[];
        repositories: string[];
        dtos: string[];
        configs: string[];
        dockerFiles: string[];
        envFiles: string[];
        testFiles: string[];
    };
    projectStats: {
        totalFiles: number;
        totalFolders: number;
        maxDepth: number;
        hasTypeScript: boolean;
        hasDocker: boolean;
        hasTests: boolean;
        hasEnvFile: boolean;
        hasCiCd: boolean;
        hasReadme: boolean;
    };
    architectureIssues: StructureIssue[];
}
export interface StructureIssue {
    title: string;
    description: string;
    severity: 'high' | 'medium' | 'low' | 'info';
    recommendation: string;
}
/**
 * Scans the folder structure of a backend project
 * Detects architecture patterns, missing layers, and structural issues
 */
export declare function scanProjectStructure(projectDir: string): StructureScanResult;
