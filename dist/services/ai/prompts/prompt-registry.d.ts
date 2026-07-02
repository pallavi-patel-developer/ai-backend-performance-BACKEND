/**
 * Prompt Registry
 *
 * Maps { type, version } → prompt builder function.
 * Add new prompt versions here without touching any other code.
 */
import { ScanContext } from '../providers/ai-provider.interface';
export type PromptType = 'performance' | 'security' | 'architecture' | 'database' | 'trend';
export interface PromptMetadata {
    version: string;
    type: PromptType;
    description: string;
}
export type PromptBuilder = (context: ScanContext) => string;
/**
 * Get the active prompt builder for a given type.
 * Falls back to 'performance:v1' if the requested type/version is not registered.
 */
export declare function getPromptBuilder(type: PromptType): PromptBuilder;
/**
 * Register a new prompt version.
 * Use this to add new prompts dynamically without restarting.
 */
export declare function registerPrompt(type: PromptType, version: string, builder: PromptBuilder, metadata: Omit<PromptMetadata, 'type' | 'version'>): void;
/**
 * List all registered prompts (for debugging / admin API).
 */
export declare function listRegisteredPrompts(): PromptMetadata[];
