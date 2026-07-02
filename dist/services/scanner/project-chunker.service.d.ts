/**
 * Large Project Chunker
 *
 * For large repositories (> 500 files or > 50k lines), sending the entire
 * context to the AI model can hit token limits or degrade reasoning quality.
 *
 * This service groups files logically by architectural layer so they can be
 * analyzed module-by-module.
 */
export interface ProjectChunk {
    id: string;
    name: string;
    filePaths: string[];
    totalLines: number;
}
/**
 * Groups a list of files into architectural chunks.
 */
export declare function chunkProject(filePaths: string[], getFileLines: (filePath: string) => number): ProjectChunk[];
