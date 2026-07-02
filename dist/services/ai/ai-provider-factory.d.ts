/**
 * AI Provider Factory
 *
 * Returns the active AI provider based on AI_PROVIDER env var.
 * Default: Gemini
 *
 * To switch providers: AI_PROVIDER=openai (no other code changes needed)
 */
import { AIProvider } from './providers/ai-provider.interface';
/**
 * Returns the configured AI provider (singleton).
 * Throws if the provider is not available (API key missing).
 */
export declare function getAIProvider(): AIProvider;
/**
 * Check which AI provider is currently active.
 */
export declare function getActiveProviderName(): string;
