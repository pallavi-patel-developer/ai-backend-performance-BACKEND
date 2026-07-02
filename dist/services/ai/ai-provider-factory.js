"use strict";
/**
 * AI Provider Factory
 *
 * Returns the active AI provider based on AI_PROVIDER env var.
 * Default: Gemini
 *
 * To switch providers: AI_PROVIDER=openai (no other code changes needed)
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getAIProvider = getAIProvider;
exports.getActiveProviderName = getActiveProviderName;
const gemini_provider_1 = require("./providers/gemini.provider");
const openai_provider_1 = require("./providers/openai.provider");
// Singleton instances (reuse across requests)
const _instances = {};
/**
 * Returns the configured AI provider (singleton).
 * Throws if the provider is not available (API key missing).
 */
function getAIProvider() {
    const providerName = (process.env.AI_PROVIDER || 'gemini').toLowerCase();
    if (_instances[providerName]) {
        return _instances[providerName];
    }
    switch (providerName) {
        case 'gemini':
            _instances.gemini = new gemini_provider_1.GeminiProvider();
            return _instances.gemini;
        case 'openai':
            _instances.openai = new openai_provider_1.OpenAIProvider();
            return _instances.openai;
        case 'anthropic':
            throw new Error('Anthropic provider not yet implemented. Use AI_PROVIDER=gemini or AI_PROVIDER=openai.');
        default:
            console.warn(`[AIProviderFactory] Unknown provider '${providerName}', falling back to Gemini.`);
            _instances.gemini = new gemini_provider_1.GeminiProvider();
            return _instances.gemini;
    }
}
/**
 * Check which AI provider is currently active.
 */
function getActiveProviderName() {
    return process.env.AI_PROVIDER || 'gemini';
}
