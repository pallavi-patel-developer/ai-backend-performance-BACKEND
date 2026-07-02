/**
 * Gemini AI Provider
 *
 * Implements the AIProvider interface using Google Gemini.
 * This is the default provider.
 *
 * To switch to OpenAI: set AI_PROVIDER=openai in .env
 * No other code changes needed.
 */

import { GoogleGenerativeAI } from '@google/generative-ai';
import { z } from 'zod';
import {
  AIProvider,
  ScanContext,
  AIReportResponse,
  AIAction,
  AICodeFix,
} from './ai-provider.interface';
import { getPromptBuilder } from '../prompts/prompt-registry';
import { DetectedIssue } from '../../scanner/zip-analyzer.service';

// ─── Zod Validation Schemas ────────────────────────────────────────────────────

const AIReferenceSchema = z.object({
  scanner: z.string(),
  file: z.string().nullable().optional(),
  line: z.number().nullable().optional(),
});

const ArchitectureRecommendationSchema = z.object({
  title: z.string(),
  reason: z.string(),
  evidence: z.array(AIReferenceSchema),
  confidenceScore: z.number().min(0).max(100).default(80),
});

const AIActionSchema = z.object({
  priority: z.number().int().min(1).max(20),
  title: z.string().min(1),
  description: z.string().min(1),
  impact: z.enum(['high', 'medium', 'low']),
  effort: z.enum(['low', 'medium', 'high']),
  estimatedImprovementPct: z.number().min(0).max(100),
  confidenceScore: z.number().min(0).max(100).default(75),
  needsManualReview: z.boolean().default(false),
  evidence: z.array(AIReferenceSchema).optional(),
});

const AICodeFixSchema = z.object({
  issueTitle: z.string().min(1),
  rootCause: z.string().optional().default(''),
  filePath: z.string().nullable().optional(),
  before: z.string(),
  after: z.string().nullable().optional(),
  explanation: z.string(),
  riskLevel: z.enum(['safe', 'low', 'medium', 'high']).default('low'),
  difficulty: z.enum(['trivial', 'easy', 'medium', 'hard']).default('easy'),
  estimatedTime: z.string().default('30 minutes'),
  confidenceScore: z.number().min(0).max(100).default(80),
  evidence: z.array(AIReferenceSchema).optional(),
});

const AIReportSchema = z.object({
  executiveSummary: z.string().min(10),
  overallScore: z.number().min(0).max(100),
  scoreExplanation: z.string().optional().default(''),
  detailedAnalysis: z.string().min(10),
  priorityActions: z.array(AIActionSchema).min(1).max(10),
  codeFixes: z.array(AICodeFixSchema).max(10),
  estimatedTotalImprovement: z.number().min(0).max(80),
  architectureRecommendations: z.array(ArchitectureRecommendationSchema),
});

// ─── Gemini Provider ───────────────────────────────────────────────────────────
export class GeminiProvider implements AIProvider {
  readonly name = 'gemini';
  readonly version = 'gemini-2.5-flash';

  private _client: GoogleGenerativeAI | null = null;

  private getClient(): GoogleGenerativeAI {
    if (!this._client) {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) throw new Error('GEMINI_API_KEY not configured');
      this._client = new GoogleGenerativeAI(apiKey);
    }
    return this._client;
  }

  async isAvailable(): Promise<boolean> {
    return !!process.env.GEMINI_API_KEY;
  }

  async generateReport(context: ScanContext): Promise<AIReportResponse> {
    // Select the correct versioned prompt builder
    const promptBuilder = getPromptBuilder('performance');
    const prompt = promptBuilder(context);

    const model = this.getClient().getGenerativeModel({
      model: this.version,
      generationConfig: {
        temperature: 0.3,      // Low temperature = more deterministic, less hallucination
        maxOutputTokens: 4096,
      },
    });

    let rawText: string;
    try {
      const result = await model.generateContent(prompt);
      rawText = result.response.text();
    } catch (err: any) {
      console.error('[GeminiProvider] API call failed:', err.message);
      return this.buildFallbackReport(context);
    }

    return this.parseAndValidate(rawText, context);
  }

  async generateTrendExplanation(
    previousScore: number,
    currentScore: number,
    newIssues: DetectedIssue[],
    resolvedIssues: DetectedIssue[]
  ): Promise<string> {
    const delta = currentScore - previousScore;
    const direction = delta > 0 ? 'improved' : delta < 0 ? 'degraded' : 'stayed the same';

    const prompt = `You are a backend performance expert. Explain this scan comparison in 2-3 concise sentences:

Previous Score: ${previousScore}/100
Current Score: ${currentScore}/100
Change: ${delta > 0 ? '+' : ''}${delta} points (${direction})

New Issues Introduced (${newIssues.length}):
${newIssues.slice(0, 5).map(i => `- [${i.severity}] ${i.title}`).join('\n')}

Issues Resolved (${resolvedIssues.length}):
${resolvedIssues.slice(0, 5).map(i => `- ${i.title}`).join('\n')}

Write a brief, actionable trend summary. Be specific about what changed.`;

    try {
      const model = this.getClient().getGenerativeModel({ model: this.version });
      const result = await model.generateContent(prompt);
      return result.response.text().trim();
    } catch {
      const direction2 = delta > 0 ? 'improved' : delta < 0 ? 'degraded' : 'unchanged';
      return `Backend performance ${direction2} by ${Math.abs(delta)} points. ${newIssues.length} new issues introduced, ${resolvedIssues.length} issues resolved.`;
    }
  }

  // ── Private helpers ──────────────────────────────────────────────────────────

  private parseAndValidate(text: string, context: ScanContext): AIReportResponse {
    try {
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error('No JSON block found in Gemini response');

      const raw = JSON.parse(jsonMatch[0]);

      // Auto-set needsManualReview for low-confidence actions
      if (Array.isArray(raw.priorityActions)) {
        raw.priorityActions = raw.priorityActions.map((a: any) => ({
          ...a,
          needsManualReview: a.needsManualReview ?? (a.confidenceScore !== undefined && a.confidenceScore < 70),
        }));
      }

      const validation = AIReportSchema.safeParse(raw);

      if (!validation.success) {
        console.warn('[GeminiProvider] Zod validation failed:',
          validation.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join(', ')
        );
        return this.mergeWithFallback(raw, context);
      }

      const report = validation.data;

      // Clamp score to be within ±5 of backend-calculated score
      const minScore = Math.max(0, context.performanceScore - 5);
      const maxScore = Math.min(100, context.performanceScore + 5);
      report.overallScore = Math.max(minScore, Math.min(maxScore, Math.round(report.overallScore)));
      report.estimatedTotalImprovement = Math.max(0, Math.min(80, Math.round(report.estimatedTotalImprovement)));

      return report as AIReportResponse;
    } catch (err: any) {
      console.warn('[GeminiProvider] Parse failed:', err.message);
      return this.buildFallbackReport(context);
    }
  }

  private mergeWithFallback(raw: any, context: ScanContext): AIReportResponse {
    const fallback = this.buildFallbackReport(context);
    return {
      executiveSummary: typeof raw.executiveSummary === 'string' && raw.executiveSummary.length > 5
        ? raw.executiveSummary : fallback.executiveSummary,
      overallScore: context.performanceScore,
      scoreExplanation: raw.scoreExplanation || fallback.scoreExplanation,
      detailedAnalysis: typeof raw.detailedAnalysis === 'string' && raw.detailedAnalysis.length > 5
        ? raw.detailedAnalysis : fallback.detailedAnalysis,
      priorityActions: Array.isArray(raw.priorityActions) && raw.priorityActions.length > 0
        ? raw.priorityActions.slice(0, 5) : fallback.priorityActions,
      codeFixes: Array.isArray(raw.codeFixes) ? raw.codeFixes.slice(0, 4) : fallback.codeFixes,
      estimatedTotalImprovement: typeof raw.estimatedTotalImprovement === 'number'
        ? Math.max(0, Math.min(80, raw.estimatedTotalImprovement)) : fallback.estimatedTotalImprovement,
      architectureRecommendations: Array.isArray(raw.architectureRecommendations)
        ? raw.architectureRecommendations : fallback.architectureRecommendations,
    };
  }

  private buildFallbackReport(context: ScanContext): AIReportResponse {
    const { criticalIssues, highIssues, performanceScore, scoreBreakdown } = context;

    const topIssues = [...criticalIssues.slice(0, 3), ...highIssues.slice(0, 2)];

    return {
      executiveSummary: `Backend analysis complete. Score: ${performanceScore}/100 (Grade: ${scoreBreakdown.grade}). ${criticalIssues.length} critical and ${highIssues.length} high-priority issues detected. Automated analysis completed; AI explanation unavailable — check GEMINI_API_KEY.`,
      overallScore: performanceScore,
      scoreExplanation: `Score of ${performanceScore} calculated from: ${scoreBreakdown.criticalPenalty} critical penalty, ${scoreBreakdown.highPenalty} high penalty, +${scoreBreakdown.bonusPoints} bonus.`,
      detailedAnalysis: `${context.architecturePattern} architecture detected with ${context.totalFiles} files. ${context.totalIssueCount} issues found across ${Object.keys(context.issuesByCategory).length} categories.`,
      priorityActions: topIssues.slice(0, 3).map((issue, idx) => ({
        priority: idx + 1,
        title: issue.title,
        description: issue.description,
        impact: issue.severity === 'critical' ? 'high' : 'medium',
        effort: 'medium',
        estimatedImprovementPct: issue.estimatedImprovementPct || 10,
        confidenceScore: 85,
        needsManualReview: false,
      })),
      codeFixes: [],
      estimatedTotalImprovement: Math.min(40, criticalIssues.length * 8 + highIssues.length * 4),
      architectureRecommendations: [
        {
          title: "Resolve Critical Issues",
          reason: `Resolve ${criticalIssues.length} critical issues immediately`,
          evidence: [],
          confidenceScore: 100
        },
        {
          title: "Address High Issues",
          reason: `Address ${highIssues.length} high-severity issues in the next sprint`,
          evidence: [],
          confidenceScore: 90
        }
      ],
    };
  }
}
