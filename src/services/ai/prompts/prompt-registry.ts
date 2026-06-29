/**
 * Prompt Registry
 *
 * Maps { type, version } → prompt builder function.
 * Add new prompt versions here without touching any other code.
 */

import { ScanContext } from '../providers/ai-provider.interface';
import { buildPerformancePromptV1 } from './performance-v1';

export type PromptType = 'performance' | 'security' | 'architecture' | 'database' | 'trend';

export interface PromptMetadata {
  version: string;
  type: PromptType;
  description: string;
}

export type PromptBuilder = (context: ScanContext) => string;

interface RegistryEntry {
  builder: PromptBuilder;
  metadata: PromptMetadata;
}

// ─── Prompt Registry ───────────────────────────────────────────────────────────
const registry: Record<string, RegistryEntry> = {
  'performance:v1': {
    builder: buildPerformancePromptV1,
    metadata: {
      version: 'v1',
      type: 'performance',
      description: 'Comprehensive performance, security, and architecture analysis',
    },
  },
  // Future: 'performance:v2', 'security:v1', 'database:v1', etc.
};

// ─── Active Versions (configurable via env) ────────────────────────────────────
const ACTIVE_VERSIONS: Record<PromptType, string> = {
  performance: process.env.PROMPT_PERFORMANCE_VERSION || 'v1',
  security: process.env.PROMPT_SECURITY_VERSION || 'v1',
  architecture: process.env.PROMPT_ARCHITECTURE_VERSION || 'v1',
  database: process.env.PROMPT_DATABASE_VERSION || 'v1',
  trend: process.env.PROMPT_TREND_VERSION || 'v1',
};

/**
 * Get the active prompt builder for a given type.
 * Falls back to 'performance:v1' if the requested type/version is not registered.
 */
export function getPromptBuilder(type: PromptType): PromptBuilder {
  const version = ACTIVE_VERSIONS[type];
  const key = `${type}:${version}`;
  const entry = registry[key];

  if (!entry) {
    console.warn(`[PromptRegistry] No prompt found for '${key}', falling back to performance:v1`);
    return registry['performance:v1'].builder;
  }

  return entry.builder;
}

/**
 * Register a new prompt version.
 * Use this to add new prompts dynamically without restarting.
 */
export function registerPrompt(
  type: PromptType,
  version: string,
  builder: PromptBuilder,
  metadata: Omit<PromptMetadata, 'type' | 'version'>
): void {
  const key = `${type}:${version}`;
  registry[key] = {
    builder,
    metadata: { type, version, ...metadata },
  };
  console.log(`[PromptRegistry] Registered prompt '${key}'`);
}

/**
 * List all registered prompts (for debugging / admin API).
 */
export function listRegisteredPrompts(): PromptMetadata[] {
  return Object.values(registry).map(e => e.metadata);
}
