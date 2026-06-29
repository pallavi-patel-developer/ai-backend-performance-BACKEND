/**
 * OpenAI Provider — Stub Implementation
 *
 * Set AI_PROVIDER=openai in .env to use OpenAI instead of Gemini.
 * Fill in the implementation when an OpenAI API key is available.
 */

import {
  AIProvider,
  ScanContext,
  AIReportResponse,
} from './ai-provider.interface';
import { DetectedIssue } from '../../scanner/zip-analyzer.service';
import { getPromptBuilder } from '../prompts/prompt-registry';

export class OpenAIProvider implements AIProvider {
  readonly name = 'openai';
  readonly version = 'gpt-4o';

  async isAvailable(): Promise<boolean> {
    return !!process.env.OPENAI_API_KEY;
  }

  async generateReport(context: ScanContext): Promise<AIReportResponse> {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error('OPENAI_API_KEY not configured');

    const promptBuilder = getPromptBuilder('performance');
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

  async generateTrendExplanation(
    previousScore: number,
    currentScore: number,
    newIssues: DetectedIssue[],
    resolvedIssues: DetectedIssue[]
  ): Promise<string> {
    const delta = currentScore - previousScore;
    return `Score ${delta > 0 ? 'improved' : 'degraded'} by ${Math.abs(delta)} points. ${newIssues.length} new issues, ${resolvedIssues.length} resolved.`;
  }
}
