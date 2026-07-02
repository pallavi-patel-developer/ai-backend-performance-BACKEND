/**
 * OpenAI Provider — Stub Implementation
 *
 * Set AI_PROVIDER=openai in .env to use OpenAI instead of Gemini.
 * Fill in the implementation when an OpenAI API key is available.
 */
import { AIProvider, ScanContext, AIReportResponse } from './ai-provider.interface';
import { DetectedIssue } from '../../scanner/zip-analyzer.service';
export declare class OpenAIProvider implements AIProvider {
    readonly name = "openai";
    readonly version = "gpt-4o";
    isAvailable(): Promise<boolean>;
    generateReport(context: ScanContext): Promise<AIReportResponse>;
    generateTrendExplanation(previousScore: number, currentScore: number, newIssues: DetectedIssue[], resolvedIssues: DetectedIssue[]): Promise<string>;
}
