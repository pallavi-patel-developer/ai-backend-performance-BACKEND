"use strict";
/**
 * Versioned Prompt Templates — Performance Analysis v1
 *
 * This is the primary prompt for backend performance analysis.
 * Gemini receives structured data, not raw code.
 * Gemini explains the pre-calculated score; it does NOT generate it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PERFORMANCE_PROMPT_V1_METADATA = void 0;
exports.buildPerformancePromptV1 = buildPerformancePromptV1;
exports.PERFORMANCE_PROMPT_V1_METADATA = {
    version: 'v1',
    type: 'performance',
    description: 'Comprehensive backend performance, security, and architecture analysis',
    modelRecommended: 'gemini-2.5-flash',
    maxOutputTokens: 4096,
};
function buildPerformancePromptV1(context) {
    const topCritical = context.criticalIssues.slice(0, 8);
    const topHigh = context.highIssues.slice(0, 5);
    const issuesList = [
        ...topCritical.map(i => `[CRITICAL] ${i.title} — ${i.filePath}${i.lineNumber ? ':' + i.lineNumber : ''}\n  ${i.description.slice(0, 120)}`),
        ...topHigh.map(i => `[HIGH] ${i.title} — ${i.filePath || 'unknown'}${i.lineNumber ? ':' + i.lineNumber : ''}`),
    ].join('\n');
    const codeExamples = context.criticalCodeSamples.slice(0, 3).map(s => `### ${s.issue}\nFile: ${s.filePath}${s.lineNumber ? ':' + s.lineNumber : ''}\n\`\`\`\n${s.code.slice(0, 300)}\n\`\`\``).join('\n\n');
    const trendContext = context.previousScore !== undefined
        ? `\n## Trend\n- Previous Score: ${context.previousScore}/100\n- Current Score: ${context.performanceScore}/100\n- Delta: ${context.scoreDelta !== undefined ? (context.scoreDelta > 0 ? '+' : '') + context.scoreDelta : 'N/A'}\n- Direction: ${context.trendDirection || 'stable'}`
        : '';
    const depContext = context.totalDeps > 0
        ? `\n## Dependencies\n- Total: ${context.totalDeps} packages\n- Vulnerable: ${context.vulnerableDeps}\n- Deprecated: ${context.deprecatedDeps.join(', ') || 'None'}\n- Heavy: ${context.heavyDeps.join(', ') || 'None'}\n- Missing critical: ${context.missingCriticalDeps.join(', ') || 'None'}`
        : '';
    const runtimeContext = context.avgLatencyMs !== undefined
        ? `\n## Runtime Metrics\n- Avg Latency: ${context.avgLatencyMs}ms\n- p95 Latency: ${context.p95LatencyMs || 'N/A'}ms\n- p99 Latency: ${context.p99LatencyMs || 'N/A'}ms\n- Availability: ${context.availabilityPct || 'N/A'}%\n- Security Score: ${context.securityScore || 'N/A'}/100\n- API Health Score: ${context.apiHealthScore || 'N/A'}/100`
        : '';
    return `You are PerfDoctor AI, a Senior Backend Performance Architect with 15+ years of experience. You are reviewing a backend analysis report.

IMPORTANT: The performance score (${context.performanceScore}/100, Grade: ${context.scoreBreakdown.grade}) has already been calculated by the backend engine. Your job is to EXPLAIN this score, not generate it. Your overallScore must equal ${context.performanceScore} ± 2.

## Project Overview
- Framework: ${context.framework}
- Language: ${context.language}
- Architecture Pattern: ${context.architecturePattern}
- Source Type: ${context.sourceType.toUpperCase()}
- Files: ${context.totalFiles} | Lines: ${context.totalLines}
- Routes: ${context.routeCount} | Controllers: ${context.controllerCount} | Services: ${context.serviceCount} | Models: ${context.modelCount}

## Pre-Calculated Score Breakdown
- Final Score: ${context.performanceScore}/100 (Grade: ${context.scoreBreakdown.grade})
- Critical Penalty: ${context.scoreBreakdown.criticalPenalty}
- High Penalty: ${context.scoreBreakdown.highPenalty}
- Security Penalty: ${context.scoreBreakdown.securityPenalty}
- Bonus Points: +${context.scoreBreakdown.bonusPoints} (${context.scoreBreakdown.bonusReasons.join(', ') || 'none'})
${trendContext}${depContext}${runtimeContext}

## Issues Summary
- Critical: ${context.criticalIssues.length} | High: ${context.highIssues.length} | Total: ${context.totalIssueCount}
- By Category: ${Object.entries(context.issuesByCategory).map(([k, v]) => `${k}: ${v}`).join(', ')}

## Top Issues Detected
${issuesList || 'No critical/high issues detected.'}

${codeExamples ? `## Critical Code Examples\n${codeExamples}` : ''}

## Your Task
As a Senior Backend Architect, provide:
1. WHY each critical issue exists and its technical root cause
2. BUSINESS IMPACT (lost revenue, user churn, security breach risk)
3. BEST SOLUTION with concrete, production-ready code
4. Your CONFIDENCE in each recommendation (0-100)
5. ARCHITECTURE recommendations specific to the detected ${context.architecturePattern} pattern

Respond with a JSON object ONLY (no markdown, no preamble):
{
  "executiveSummary": "2-3 sentence business-level summary",
  "overallScore": ${context.performanceScore},
  "scoreExplanation": "why this score — reference specific issues and bonuses",
  "detailedAnalysis": "technical paragraph mentioning architecture pattern, top risks, and why",
  "priorityActions": [
    {
      "priority": 1,
      "title": "action title",
      "description": "specific steps — what to do, how to do it, why it matters",
      "impact": "high|medium|low",
      "effort": "low|medium|high",
      "estimatedImprovementPct": <0-50>,
      "confidenceScore": <0-100>,
      "needsManualReview": <true if confidenceScore < 70>
    }
  ],
  "codeFixes": [
    {
      "issueTitle": "issue name",
      "rootCause": "why this problem exists technically",
      "filePath": "optional",
      "before": "the problematic code",
      "after": "the fixed, production-ready code",
      "explanation": "why this fix works and what it prevents",
      "riskLevel": "safe|low|medium|high",
      "difficulty": "trivial|easy|medium|hard",
      "estimatedTime": "30 minutes",
      "confidenceScore": <0-100>
    }
  ],
  "estimatedTotalImprovement": <0-80>,
  "architectureRecommendations": ["specific recommendation 1", "specific recommendation 2", "specific recommendation 3"],
  "scoreExplanation": "explain the ${context.performanceScore} score in plain English"
}

Provide 3-5 priority actions and 2-4 code fixes. Be specific. Reference actual file paths when available. Mark low-confidence recommendations with needsManualReview: true.`;
}
