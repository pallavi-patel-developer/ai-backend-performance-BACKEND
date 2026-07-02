/**
 * Versioned Prompt Templates — Performance Analysis v1
 *
 * This is the primary prompt for backend performance analysis.
 * Gemini receives structured data, not raw code.
 * Gemini explains the pre-calculated score; it does NOT generate it.
 */

import { ScanContext } from '../providers/ai-provider.interface';

export const PERFORMANCE_PROMPT_V1_METADATA = {
  version: 'v1',
  type: 'performance',
  description: 'Comprehensive backend performance, security, and architecture analysis',
  modelRecommended: 'gemini-2.5-flash',
  maxOutputTokens: 4096,
};

export function buildPerformancePromptV1(context: ScanContext): string {
  const topCritical = context.criticalIssues;
  const topHigh = context.highIssues;
  const topMedium = context.mediumIssues;
  const topLow = context.lowIssues;
  
  // Decide which issues to explain (prioritize critical/high, fallback to medium/low)
  const targetIssues = [...topCritical, ...topHigh];
  if (targetIssues.length === 0) {
    targetIssues.push(...topMedium, ...topLow);
  }

  const issuesList = targetIssues.map(i => 
    `[${i.severity.toUpperCase()}] ${i.title} — File: ${i.filePath || 'unknown'}${i.lineNumber ? ':' + i.lineNumber : ''}\n  Category: ${i.category}\n  Desc: ${i.description}`
  ).join('\n\n');

  const codeExamples = context.criticalCodeSamples.slice(0, 3).map(s =>
    `### ${s.issue}\nFile: ${s.filePath}${s.lineNumber ? ':' + s.lineNumber : ''}\n\`\`\`\n${s.code.slice(0, 300)}\n\`\`\``
  ).join('\n\n');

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

IMPORTANT: The performance score (${context.performanceScore}/100, Grade: ${context.scoreBreakdown.grade}) has already been calculated by the backend engine. Your job is to EXPLAIN this score, not generate it. Your overallScore must equal ${context.performanceScore}.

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
- Critical: ${context.criticalIssues.length} | High: ${context.highIssues.length} | Medium: ${context.mediumIssues.length} | Total: ${context.totalIssueCount}
- By Category: ${Object.entries(context.issuesByCategory).map(([k, v]) => `${k}: ${v}`).join(', ')}

## Targeted Issues Detected
${issuesList || 'No issues detected.'}

${codeExamples ? `## Critical Code Examples\n${codeExamples}` : ''}

## Your Task
As a Senior Backend Architect, analyze the "Targeted Issues Detected" and provide:
1. WHY each issue exists and its technical root cause.
2. BUSINESS IMPACT (lost revenue, user churn, security breach risk).
3. BEST SOLUTION. If you have enough context, generate before/after code. If not, explain the solution conceptually. Do NOT invent code.
4. Merge duplicate recommendations if they refer to the same underlying problem.
5. Provide evidence-based Architecture Recommendations.

Respond with a JSON object ONLY (no markdown, no preamble):
{
  "executiveSummary": "2-3 sentence business-level summary based strictly on the provided data.",
  "overallScore": ${context.performanceScore},
  "scoreExplanation": "why this score was given, referencing specific issues and bonuses from the breakdown.",
  "detailedAnalysis": "technical paragraph mentioning the actual architecture pattern, top risks, and why.",
  "priorityActions": [
    {
      "priority": 1,
      "title": "action title",
      "description": "specific steps — what to do, how to do it, why it matters",
      "impact": "high|medium|low",
      "effort": "low|medium|high",
      "estimatedImprovementPct": <0-50>,
      "confidenceScore": <0-100>,
      "needsManualReview": <true if confidenceScore < 70>,
      "evidence": [{"scanner": "AST Scanner or Database Scanner", "file": "path/to/file", "line": 123}]
    }
  ],
  "codeFixes": [
    {
      "issueTitle": "must match an issue title exactly",
      "rootCause": "why this problem exists technically",
      "filePath": "actual file path if available, or null",
      "before": "the problematic code if provided in context, else conceptual explanation",
      "after": "the fixed, production-ready code if context allows, else null",
      "explanation": "why this fix works and what it prevents",
      "riskLevel": "safe|low|medium|high",
      "difficulty": "trivial|easy|medium|hard",
      "estimatedTime": "30 minutes",
      "confidenceScore": <0-100>,
      "evidence": [{"scanner": "Dependency Scanner or URL Scanner", "file": "path/to/file", "line": 123}]
    }
  ],
  "estimatedTotalImprovement": <0-80>,
  "architectureRecommendations": [
    {
      "title": "specific recommendation title based on evidence",
      "reason": "why this is recommended",
      "evidence": [{"scanner": "Structure Scanner", "file": "null", "line": null}],
      "confidenceScore": <0-100>
    }
  ]
}

## STRICT ANTI-HALLUCINATION RULES:
1. Explain EVERY issue provided in the "Targeted Issues Detected" section.
2. NEVER invent issues.
3. NEVER invent recommendations.
4. NEVER invent files, line numbers, code, or package names. If information is unavailable, return \`null\` instead of guessing.
5. Every recommendation (action, fix, architecture) MUST reference the specific scanner evidence that caused it.
6. NEVER recommend generic best practices (e.g. Redis, Helmet, Pagination, Rate Limiting, Caching) UNLESS the scanner evidence explicitly supports those recommendations.
7. Backend scanners are the ONLY source of truth. You are only responsible for reasoning over the provided evidence.
8. If there are no architecture findings, return [] for architectureRecommendations.`;
}
