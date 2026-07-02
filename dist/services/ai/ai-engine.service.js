"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateAIReport = generateAIReport;
const generative_ai_1 = require("@google/generative-ai");
const context_builder_service_1 = require("../context/context-builder.service");
const performance_v1_1 = require("./prompts/performance-v1");
const performance_score_service_1 = require("../scoring/performance-score.service");
let genAI = null;
function getGenAI() {
    if (!genAI) {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey)
            throw new Error('GEMINI_API_KEY not configured');
        genAI = new generative_ai_1.GoogleGenerativeAI(apiKey);
    }
    return genAI;
}
/**
 * Generates AI report from scan results.
 *
 * CRITICAL CONTRACT:
 * - The performance score is ALWAYS calculated by `calculatePerformanceScore()` — never by Gemini.
 * - Gemini only EXPLAINS the pre-calculated score.
 * - The `overallScore` field in the returned AIReport is always the deterministic backend score.
 * - Gemini's own score suggestion is silently overridden.
 */
async function generateAIReport(scanData, techStack, sourceType, sourceValue, previousScan) {
    const model = getGenAI().getGenerativeModel({
        model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
        generationConfig: { responseMimeType: 'application/json' },
    });
    // ── Step 1: Calculate deterministic score (source of truth) ──────────────
    const codeData = 'issues' in scanData ? scanData : null;
    const urlData = sourceType === 'url' ? scanData : null;
    const scoreResult = (0, performance_score_service_1.calculatePerformanceScore)({
        issues: codeData?.issues || [],
        security: urlData?.security,
        latencies: urlData?.latencies,
        hasTests: codeData?.structureScan?.projectStats.hasTests,
        hasDocker: codeData?.structureScan?.projectStats.hasDocker,
        hasCiCd: codeData?.structureScan?.projectStats.hasCiCd,
        hasInputValidation: !!codeData?.dependencyScan?.issues.some(i => i.title.includes('Input Validation') === false),
        hasStructuredLogger: !!codeData?.dependencyScan?.detectedPackages?.some(p => ['pino', 'winston', 'bunyan'].includes(p)),
    });
    // ── Step 2: Build structured context for AI ───────────────────────────────
    const context = (0, context_builder_service_1.buildScanContext)({
        sourceType,
        codeAnalysis: codeData || undefined,
        urlMetrics: urlData || undefined,
        scoreResult,
        previousScan,
        projectName: sourceValue,
    });
    const prompt = (0, performance_v1_1.buildPerformancePromptV1)(context);
    try {
        const result = await model.generateContent(prompt);
        const text = result.response.text();
        const parsed = parseAIResponse(text);
        // ── CRITICAL: Override AI score with deterministic backend score ──────
        parsed.overallScore = scoreResult.score;
        parsed.isFallback = false;
        return parsed;
    }
    catch (err) {
        console.error('[AI Engine] Gemini API error — falling back to rule-based report:', err.message);
        return generateFallbackReport(scoreResult.score, codeData, urlData);
    }
}
function parseAIResponse(text) {
    try {
        // Strip markdown code fences if present
        const cleaned = text.replace(/^```(?:json)?\s*/m, '').replace(/\s*```$/m, '').trim();
        const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
        if (!jsonMatch)
            throw new Error('No JSON object found in AI response');
        return JSON.parse(jsonMatch[0]);
    }
    catch (parseErr) {
        console.error('[AI Engine] Failed to parse Gemini response as JSON:', parseErr.message);
        throw parseErr; // Re-throw so caller uses fallback
    }
}
/**
 * Rule-based fallback report.
 *
 * GUARANTEE: No hardcoded recommendations.
 * Every output is derived from real scanner data.
 * If no scanner data → empty arrays.
 */
function generateFallbackReport(deterministicScore, codeData, urlData) {
    const issues = codeData?.issues || [];
    const criticalIssues = issues.filter(i => i.severity === 'critical');
    const highIssues = issues.filter(i => i.severity === 'high');
    // Priority actions — derived from real critical/high issues only
    const priorityActions = [
        ...criticalIssues.slice(0, 3),
        ...highIssues.slice(0, 2),
    ].map((issue, idx) => ({
        priority: idx + 1,
        title: issue.title,
        description: issue.description,
        impact: issue.severity === 'critical' ? 'high' : 'medium',
        effort: 'medium',
        estimatedImprovementPct: issue.estimatedImprovementPct,
        confidenceScore: 70,
        needsManualReview: true,
    }));
    // Architecture recommendations — derived from real structure issues only
    const structureIssues = codeData?.structureScan?.architectureIssues || [];
    const depIssues = codeData?.dependencyScan?.issues || [];
    const architectureRecommendations = [
        ...structureIssues.map(i => `${i.title}: ${i.recommendation}`),
        ...depIssues
            .filter(i => i.severity === 'high' || i.severity === 'critical')
            .slice(0, 3)
            .map(i => `${i.title}: ${i.recommendedAction}`),
    ].slice(0, 5);
    // URL-specific issues
    if (urlData && !urlData.security.hasHttps) {
        architectureRecommendations.push('Enable HTTPS to encrypt all traffic in transit.');
    }
    // The fallback report does not generate code fixes.
    const codeFixes = [];
    // Build executive summary from real numbers
    const totalIssueCount = issues.filter(i => i.severity !== 'info').length;
    const executiveSummary = totalIssueCount > 0
        ? `Static analysis detected ${totalIssueCount} issues (${criticalIssues.length} critical, ${highIssues.length} high severity). Score: ${deterministicScore}/100. AI explanation unavailable — results are based on scanner findings only.`
        : `No significant issues detected during scan. Score: ${deterministicScore}/100. AI explanation unavailable — results are based on scanner findings only.`;
    const estimatedTotalImprovement = Math.min(70, issues.reduce((sum, i) => sum + (i.estimatedImprovementPct || 0), 0));
    return {
        executiveSummary,
        overallScore: deterministicScore, // Always the deterministic backend score
        detailedAnalysis: `Rule-based fallback analysis. ${criticalIssues.length} critical and ${highIssues.length} high-severity issues found by static scanners. Gemini AI explanation was not available — please retry the scan for full AI insights.`,
        priorityActions,
        codeFixes,
        estimatedTotalImprovement,
        architectureRecommendations,
        isFallback: true,
    };
}
