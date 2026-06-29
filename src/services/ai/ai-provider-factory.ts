/**
 * AI Provider Factory
 *
 * Returns the active AI provider based on AI_PROVIDER env var.
 * Default: Gemini
 *
 * To switch providers: AI_PROVIDER=openai (no other code changes needed)
 */

import { AIProvider } from './providers/ai-provider.interface';
import { GeminiProvider } from './providers/gemini.provider';
import { OpenAIProvider } from './providers/openai.provider';

type ProviderName = 'gemini' | 'openai' | 'anthropic';

// Singleton instances (reuse across requests)
const _instances: Partial<Record<ProviderName, AIProvider>> = {};

/**
 * Returns the configured AI provider (singleton).
 * Throws if the provider is not available (API key missing).
 */
export function getAIProvider(): AIProvider {
  const providerName = (process.env.AI_PROVIDER || 'gemini').toLowerCase() as ProviderName;

  if (_instances[providerName]) {
    return _instances[providerName]!;
  }

  switch (providerName) {
    case 'gemini':
      _instances.gemini = new GeminiProvider();
      return _instances.gemini;

    case 'openai':
      _instances.openai = new OpenAIProvider();
      return _instances.openai;

    case 'anthropic':
      throw new Error('Anthropic provider not yet implemented. Use AI_PROVIDER=gemini or AI_PROVIDER=openai.');

    default:
      console.warn(`[AIProviderFactory] Unknown provider '${providerName}', falling back to Gemini.`);
      _instances.gemini = new GeminiProvider();
      return _instances.gemini;
  }
}

/**
 * Check which AI provider is currently active.
 */
export function getActiveProviderName(): string {
  return process.env.AI_PROVIDER || 'gemini';
}
