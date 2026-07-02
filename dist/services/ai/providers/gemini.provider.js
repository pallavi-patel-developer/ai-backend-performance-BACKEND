"use strict";
/**
 * Gemini AI Provider
 *
 * Implements the AIProvider interface using Google Gemini.
 * This is the default provider.
 *
 * To switch to OpenAI: set AI_PROVIDER=openai in .env
 * No other code changes needed.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GeminiProvider = void 0;
const generative_ai_1 = require("@google/generative-ai");
const zod_1 = require("zod");
const prompt_registry_1 = require("../prompts/prompt-registry");
// ─── Zod Validation Schemas ────────────────────────────────────────────────────
const AIActionSchema = zod_1.z.object({
    priority: zod_1.z.number().int().min(1).max(20),
    title: zod_1.z.string().min(1),
    description: zod_1.z.string().min(1),
    impact: zod_1.z.enum(['high', 'medium', 'low']),
    effort: zod_1.z.enum(['low', 'medium', 'high']),
    estimatedImprovementPct: zod_1.z.number().min(0).max(100),
    confidenceScore: zod_1.z.number().min(0).max(100).default(75),
    needsManualReview: zod_1.z.boolean().default(false),
});
const AICodeFixSchema = zod_1.z.object({
    issueTitle: zod_1.z.string().min(1),
    rootCause: zod_1.z.string().optional().default(''),
    filePath: zod_1.z.string().optional(),
    before: zod_1.z.string(),
    after: zod_1.z.string(),
    explanation: zod_1.z.string(),
    riskLevel: zod_1.z.enum(['safe', 'low', 'medium', 'high']).default('low'),
    difficulty: zod_1.z.enum(['trivial', 'easy', 'medium', 'hard']).default('easy'),
    estimatedTime: zod_1.z.string().default('30 minutes'),
    confidenceScore: zod_1.z.number().min(0).max(100).default(80),
});
const AIReportSchema = zod_1.z.object({
    executiveSummary: zod_1.z.string().min(10),
    overallScore: zod_1.z.number().min(0).max(100),
    scoreExplanation: zod_1.z.string().optional().default(''),
    detailedAnalysis: zod_1.z.string().min(10),
    priorityActions: zod_1.z.array(AIActionSchema).min(1).max(10),
    codeFixes: zod_1.z.array(AICodeFixSchema).max(10),
    estimatedTotalImprovement: zod_1.z.number().min(0).max(80),
    architectureRecommendations: zod_1.z.array(zod_1.z.string()),
});
// ─── Gemini Provider ───────────────────────────────────────────────────────────
class GeminiProvider {
    constructor() {
        this.name = 'gemini';
        this.version = 'gemini-2.5-flash';
        this._client = null;
    }
    getClient() {
        if (!this._client) {
            const apiKey = process.env.GEMINI_API_KEY;
            if (!apiKey)
                throw new Error('GEMINI_API_KEY not configured');
            this._client = new generative_ai_1.GoogleGenerativeAI(apiKey);
        }
        return this._client;
    }
    async isAvailable() {
        return !!process.env.GEMINI_API_KEY;
    }
    async generateReport(context) {
        // Select the correct versioned prompt builder
        const promptBuilder = (0, prompt_registry_1.getPromptBuilder)('performance');
        const prompt = promptBuilder(context);
        const model = this.getClient().getGenerativeModel({
            model: this.version,
            generationConfig: {
                temperature: 0.3, // Low temperature = more deterministic, less hallucination
                maxOutputTokens: 4096,
            },
        });
        let rawText;
        try {
            const result = await model.generateContent(prompt);
            rawText = result.response.text();
        }
        catch (err) {
            console.error('[GeminiProvider] API call failed:', err.message);
            return this.buildFallbackReport(context);
        }
        return this.parseAndValidate(rawText, context);
    }
    async generateTrendExplanation(previousScore, currentScore, newIssues, resolvedIssues) {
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
        }
        catch {
            const direction2 = delta > 0 ? 'improved' : delta < 0 ? 'degraded' : 'unchanged';
            return `Backend performance ${direction2} by ${Math.abs(delta)} points. ${newIssues.length} new issues introduced, ${resolvedIssues.length} issues resolved.`;
        }
    }
    // ── Private helpers ──────────────────────────────────────────────────────────
    parseAndValidate(text, context) {
        try {
            const jsonMatch = text.match(/\{[\s\S]*\}/);
            if (!jsonMatch)
                throw new Error('No JSON block found in Gemini response');
            const raw = JSON.parse(jsonMatch[0]);
            // Auto-set needsManualReview for low-confidence actions
            if (Array.isArray(raw.priorityActions)) {
                raw.priorityActions = raw.priorityActions.map((a) => ({
                    ...a,
                    needsManualReview: a.needsManualReview ?? (a.confidenceScore !== undefined && a.confidenceScore < 70),
                }));
            }
            const validation = AIReportSchema.safeParse(raw);
            if (!validation.success) {
                console.warn('[GeminiProvider] Zod validation failed:', validation.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join(', '));
                return this.mergeWithFallback(raw, context);
            }
            const report = validation.data;
            // Clamp score to be within ±5 of backend-calculated score
            const minScore = Math.max(0, context.performanceScore - 5);
            const maxScore = Math.min(100, context.performanceScore + 5);
            report.overallScore = Math.max(minScore, Math.min(maxScore, Math.round(report.overallScore)));
            report.estimatedTotalImprovement = Math.max(0, Math.min(80, Math.round(report.estimatedTotalImprovement)));
            return report;
        }
        catch (err) {
            console.warn('[GeminiProvider] Parse failed:', err.message);
            return this.buildFallbackReport(context);
        }
    }
    mergeWithFallback(raw, context) {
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
    buildFallbackReport(context) {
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
                `Resolve ${criticalIssues.length} critical issues immediately`,
                `Address ${highIssues.length} high-severity issues in the next sprint`,
                `Consider adding tests, Docker, and CI/CD for bonus score points`,
            ],
        };
    }
}
exports.GeminiProvider = GeminiProvider;
