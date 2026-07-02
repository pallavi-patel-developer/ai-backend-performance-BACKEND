"use strict";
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.generatePdfReport = generatePdfReport;
const pdfkit_1 = __importDefault(require("pdfkit"));
const supabase_1 = require("../../config/supabase");
const scan_worker_1 = require("../../workers/scan.worker");
const stream_1 = __importDefault(require("stream"));
async function generatePdfReport(scanId) {
    // 1. Fetch scan data and report
    let scan;
    let report;
    if (supabase_1.DEMO_MODE) {
        scan = scan_worker_1.workerDemoScans.get(scanId);
        report = scan_worker_1.workerDemoReports.get(scanId);
        if (!scan || !report)
            throw new Error('Report not found (Demo Mode)');
    }
    else {
        const [scanRes, reportRes] = await Promise.all([
            supabase_1.supabaseAdmin.from('scans').select('*').eq('id', scanId).single(),
            supabase_1.supabaseAdmin.from('ai_reports').select('*').eq('scan_id', scanId).single(),
        ]);
        if (scanRes.error || !scanRes.data)
            throw new Error('Scan not found');
        if (reportRes.error || !reportRes.data)
            throw new Error('Report not found');
        scan = scanRes.data;
        report = reportRes.data;
    }
    // 2. Generate PDF
    return new Promise((resolve, reject) => {
        try {
            const doc = new pdfkit_1.default({ margin: 50, size: 'A4' });
            const chunks = [];
            const writeStream = new stream_1.default.PassThrough();
            writeStream.on('data', chunk => chunks.push(chunk));
            writeStream.on('end', () => resolve(Buffer.concat(chunks)));
            writeStream.on('error', reject);
            doc.pipe(writeStream);
            // --- COLORS & STYLES ---
            const colors = {
                primary: '#2563EB', // Blue
                text: '#1F2937', // Gray 800
                lightText: '#6B7280', // Gray 500
                critical: '#EF4444', // Red
                high: '#F97316', // Orange
                success: '#10B981', // Green
            };
            // --- HEADER ---
            doc.fontSize(24).fillColor(colors.primary).text('PerfDoctor AI', { align: 'left' });
            doc.fontSize(12).fillColor(colors.lightText).text('Backend Performance & Architecture Scan Report', { align: 'left' });
            doc.moveDown(2);
            // --- OVERVIEW ---
            doc.fontSize(18).fillColor(colors.text).text('Executive Summary');
            doc.moveDown(0.5);
            doc.fontSize(11).text(report.executive_summary || 'No summary provided.', { align: 'justify' });
            doc.moveDown(2);
            // --- SCORE SECTION ---
            doc.rect(50, doc.y, 495, 80).fill('#F3F4F6');
            const startY = doc.y;
            const scoreColor = scan.overall_score >= 80 ? colors.success : scan.overall_score >= 50 ? colors.high : colors.critical;
            doc.fillColor(scoreColor).fontSize(36).text(`${scan.overall_score}/100`, 70, startY + 20);
            doc.fillColor(colors.text).fontSize(10)
                .text(`Issues Found: ${scan.issues_count || 0}`, 200, startY + 25)
                .text(`Critical Issues: ${scan.critical_count || 0}`, 200, startY + 40);
            const latencyText = scan.avg_latency_ms ? `${scan.avg_latency_ms}ms avg latency` : 'Static codebase scan';
            doc.text(latencyText, 350, startY + 25);
            doc.text(`Estimated Improvement: +${report.estimated_total_improvement || 0}%`, 350, startY + 40);
            doc.moveDown(4);
            // --- PRIORITY ACTIONS ---
            doc.x = 50;
            doc.fontSize(18).fillColor(colors.primary).text('Priority Actions');
            doc.moveDown(1);
            if (report.priority_actions && Array.isArray(report.priority_actions)) {
                report.priority_actions.forEach((action, index) => {
                    doc.fontSize(14).fillColor(colors.text).text(`${index + 1}. ${action.title}`);
                    doc.fontSize(10).fillColor(colors.lightText)
                        .text(`Impact: ${action.impact.toUpperCase()} | Effort: ${action.effort.toUpperCase()} | Est. Improvement: +${action.estimatedImprovementPct}% | Confidence: ${action.confidenceScore}%`);
                    doc.moveDown(0.5);
                    doc.fontSize(11).fillColor(colors.text).text(action.description);
                    doc.moveDown(1.5);
                });
            }
            else {
                doc.fontSize(11).fillColor(colors.text).text('No priority actions detected.');
                doc.moveDown(2);
            }
            // --- PAGE BREAK FOR CODE FIXES ---
            doc.addPage();
            doc.fontSize(18).fillColor(colors.primary).text('Recommended Code Fixes');
            doc.moveDown(1);
            if (report.code_fixes && Array.isArray(report.code_fixes) && report.code_fixes.length > 0) {
                report.code_fixes.forEach((fix) => {
                    doc.fontSize(14).fillColor(colors.text).text(fix.issueTitle);
                    if (fix.filePath) {
                        doc.fontSize(10).fillColor(colors.lightText).text(`File: ${fix.filePath}`);
                    }
                    doc.moveDown(0.5);
                    doc.fontSize(10).fillColor(colors.critical).text('Root Cause: ', { continued: true })
                        .fillColor(colors.text).text(fix.rootCause || 'N/A');
                    doc.fontSize(10).fillColor(colors.lightText)
                        .text(`Risk Level: ${fix.riskLevel} | Difficulty: ${fix.difficulty} | Est. Time: ${fix.estimatedTime}`);
                    doc.moveDown(0.5);
                    doc.fontSize(11).fillColor(colors.text).text(fix.explanation);
                    doc.moveDown(1);
                    // Before Code
                    doc.rect(50, doc.y, 495, doc.heightOfString(fix.before, { width: 475 }) + 20).fill('#FEF2F2');
                    doc.fillColor('#991B1B').fontSize(9).text('BEFORE (Problematic):', 60, doc.y + 10);
                    doc.fillColor('#7F1D1D').font('Courier').text(fix.before, 60, doc.y + 5, { width: 475 });
                    doc.moveDown(2);
                    doc.font('Helvetica');
                    // After Code
                    doc.rect(50, doc.y, 495, doc.heightOfString(fix.after, { width: 475 }) + 20).fill('#ECFDF5');
                    doc.fillColor('#065F46').fontSize(9).text('AFTER (Fixed):', 60, doc.y + 10);
                    doc.fillColor('#064E3B').font('Courier').text(fix.after, 60, doc.y + 5, { width: 475 });
                    doc.moveDown(2.5);
                    doc.font('Helvetica');
                });
            }
            else {
                doc.fontSize(11).fillColor(colors.text).text('No code fixes provided.');
            }
            // --- ARCHITECTURE RECOMMENDATIONS ---
            doc.addPage();
            doc.fontSize(18).fillColor(colors.primary).text('Architecture & System Recommendations');
            doc.moveDown(1);
            if (report.architecture_recommendations && Array.isArray(report.architecture_recommendations)) {
                report.architecture_recommendations.forEach((rec) => {
                    doc.fontSize(11).fillColor(colors.text).text(`• ${rec}`);
                    doc.moveDown(0.5);
                });
            }
            // --- FOOTER ---
            doc.fontSize(9).fillColor(colors.lightText).text(`Generated by PerfDoctor AI on ${new Date().toLocaleDateString()}`, 50, doc.page.height - 50, { align: 'center' });
            doc.end();
        }
        catch (err) {
            reject(err);
        }
    });
}
