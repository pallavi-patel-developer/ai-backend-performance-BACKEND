/**
 * Versioned Prompt Templates — Performance Analysis v1
 *
 * This is the primary prompt for backend performance analysis.
 * Gemini receives structured data, not raw code.
 * Gemini explains the pre-calculated score; it does NOT generate it.
 */
import { ScanContext } from '../providers/ai-provider.interface';
export declare const PERFORMANCE_PROMPT_V1_METADATA: {
    version: string;
    type: string;
    description: string;
    modelRecommended: string;
    maxOutputTokens: number;
};
export declare function buildPerformancePromptV1(context: ScanContext): string;
