/**
 * Gemini AI Provider
 *
 * Implements the AIProvider interface using Google Gemini.
 * This is the default provider.
 *
 * To switch to OpenAI: set AI_PROVIDER=openai in .env
 * No other code changes needed.
 */
import { AIProvider, ScanContext, AIReportResponse } from './ai-provider.interface';
import { DetectedIssue } from '../../scanner/zip-analyzer.service';
export declare class GeminiProvider implements AIProvider {
    readonly name = "gemini";
    readonly version = "gemini-2.5-flash";
    private _client;
    private getClient;
    isAvailable(): Promise<boolean>;
    generateReport(context: ScanContext): Promise<AIReportResponse>;
    generateTrendExplanation(previousScore: number, currentScore: number, newIssues: DetectedIssue[], resolvedIssues: DetectedIssue[]): Promise<string>;
    private parseAndValidate;
    private mergeWithFallback;
    private buildFallbackReport;
}
