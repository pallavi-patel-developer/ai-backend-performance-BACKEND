"use strict";
/**
 * OpenAI Provider — Stub Implementation
 *
 * Set AI_PROVIDER=openai in .env to use OpenAI instead of Gemini.
 * Fill in the implementation when an OpenAI API key is available.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenAIProvider = void 0;
const prompt_registry_1 = require("../prompts/prompt-registry");
class OpenAIProvider {
    constructor() {
        this.name = 'openai';
        this.version = 'gpt-4o';
    }
    async isAvailable() {
        return !!process.env.OPENAI_API_KEY;
    }
    async generateReport(context) {
        const apiKey = process.env.OPENAI_API_KEY;
        if (!apiKey)
            throw new Error('OPENAI_API_KEY not configured');
        const promptBuilder = (0, prompt_registry_1.getPromptBuilder)('performance');
        const prompt = promptBuilder(context);
        // TODO: Implement OpenAI API call
        // const openai = new OpenAI({ apiKey });
        // const completion = await openai.chat.completions.create({
        //   model: this.version,
        //   messages: [{ role: 'user', content: prompt }],
        //   temperature: 0.3,
        //   max_tokens: 4096,
        // });
        // return parseResponse(completion.choices[0].message.content, context);
        throw new Error('OpenAI provider not yet fully implemented. Set AI_PROVIDER=gemini to use Gemini.');
    }
    async generateTrendExplanation(previousScore, currentScore, newIssues, resolvedIssues) {
        const delta = currentScore - previousScore;
        return `Score ${delta > 0 ? 'improved' : 'degraded'} by ${Math.abs(delta)} points. ${newIssues.length} new issues, ${resolvedIssues.length} resolved.`;
    }
}
exports.OpenAIProvider = OpenAIProvider;
