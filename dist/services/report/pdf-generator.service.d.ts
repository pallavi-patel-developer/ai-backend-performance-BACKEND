/**
 * PDF Generator Service
 *
 * Generates a polished, professional PDF report from the AI Scan Report.
 * Includes:
 * - Executive Summary
 * - Overall Score & Metrics
 * - Top Priority Actions
 * - Code Fixes
 */
export declare function generatePdfReport(scanId: string): Promise<Buffer>;
