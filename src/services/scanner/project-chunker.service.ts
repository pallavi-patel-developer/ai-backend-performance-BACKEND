/**
 * Large Project Chunker
 *
 * For large repositories (> 500 files or > 50k lines), sending the entire
 * context to the AI model can hit token limits or degrade reasoning quality.
 *
 * This service groups files logically by architectural layer so they can be
 * analyzed module-by-module.
 */

import path from 'path';

export interface ProjectChunk {
  id: string;
  name: string; // e.g. "Controllers", "Services", "Database"
  filePaths: string[];
  totalLines: number;
}

const CHUNK_MAPPING: Record<string, RegExp[]> = {
  Controllers: [/\/controllers?\//i, /.*controller\.(ts|js)$/i, /\/routes?\//i, /.*route\.(ts|js)$/i],
  Services: [/\/services?\//i, /.*service\.(ts|js)$/i, /\/use-cases?\//i, /.*usecase\.(ts|js)$/i],
  Database: [/\/models?\//i, /.*model\.(ts|js)$/i, /\/repositories?\//i, /.*repo\.(ts|js)$/i, /\/db\//i, /\/database\//i, /\/prisma\//i],
  Middleware: [/\/middlewares?\//i, /.*middleware\.(ts|js)$/i, /\/guards?\//i, /.*guard\.(ts|js)$/i],
  Configs: [/\/configs?\//i, /.*config\.(ts|js)$/i, /env/i],
  Infrastructure: [/\/docker\//i, /dockerfile/i, /\.ya?ml$/i, /\.github\//i, /\.gitlab/i],
  Tests: [/\/tests?\//i, /.*\.spec\.(ts|js)$/i, /.*\.test\.(ts|js)$/i, /\/__tests__\//i],
};

const MAX_LINES_PER_CHUNK = 10000;

/**
 * Groups a list of files into architectural chunks.
 */
export function chunkProject(filePaths: string[], getFileLines: (filePath: string) => number): ProjectChunk[] {
  const chunks: Record<string, ProjectChunk> = {};
  
  for (const name of Object.keys(CHUNK_MAPPING)) {
    chunks[name] = { id: name.toLowerCase(), name, filePaths: [], totalLines: 0 };
  }
  chunks['Other'] = { id: 'other', name: 'Other', filePaths: [], totalLines: 0 };

  for (const filePath of filePaths) {
    let matched = false;
    for (const [name, regexes] of Object.entries(CHUNK_MAPPING)) {
      if (regexes.some(r => r.test(filePath))) {
        chunks[name].filePaths.push(filePath);
        matched = true;
        break;
      }
    }
    
    if (!matched) {
      chunks['Other'].filePaths.push(filePath);
    }
  }

  // Populate line counts
  const finalChunks: ProjectChunk[] = [];
  for (const chunk of Object.values(chunks)) {
    if (chunk.filePaths.length === 0) continue;
    
    let currentTotalLines = 0;
    for (const filePath of chunk.filePaths) {
      currentTotalLines += getFileLines(filePath);
    }
    
    chunk.totalLines = currentTotalLines;
    
    // Split chunk if it exceeds MAX_LINES_PER_CHUNK
    if (chunk.totalLines > MAX_LINES_PER_CHUNK) {
      const splitChunks = splitLargeChunk(chunk, getFileLines);
      finalChunks.push(...splitChunks);
    } else {
      finalChunks.push(chunk);
    }
  }

  return finalChunks;
}

function splitLargeChunk(chunk: ProjectChunk, getFileLines: (filePath: string) => number): ProjectChunk[] {
  const splits: ProjectChunk[] = [];
  let currentSplit: ProjectChunk = { id: `${chunk.id}-1`, name: `${chunk.name} (Part 1)`, filePaths: [], totalLines: 0 };
  let splitIndex = 1;

  for (const filePath of chunk.filePaths) {
    const lines = getFileLines(filePath);
    
    if (currentSplit.totalLines + lines > MAX_LINES_PER_CHUNK && currentSplit.filePaths.length > 0) {
      splits.push(currentSplit);
      splitIndex++;
      currentSplit = { id: `${chunk.id}-${splitIndex}`, name: `${chunk.name} (Part ${splitIndex})`, filePaths: [], totalLines: 0 };
    }
    
    currentSplit.filePaths.push(filePath);
    currentSplit.totalLines += lines;
  }
  
  if (currentSplit.filePaths.length > 0) {
    splits.push(currentSplit);
  }
  
  return splits;
}
