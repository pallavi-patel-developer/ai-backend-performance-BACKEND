"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const helmet_1 = __importDefault(require("helmet"));
const dotenv_1 = __importDefault(require("dotenv"));
const path_1 = __importDefault(require("path"));
const fs_1 = __importDefault(require("fs"));
// Routes
const scan_routes_1 = require("./api/rest/scan.routes");
const report_routes_1 = require("./api/rest/report.routes");
const auth_routes_1 = require("./api/rest/auth.routes");
const billing_routes_1 = require("./api/rest/billing.routes");
dotenv_1.default.config();
const app = (0, express_1.default)();
const PORT = process.env.PORT || 8080;
// ─── Middleware ────────────────────────────────────────────────────────────
app.use((0, helmet_1.default)());
app.use((0, cors_1.default)({
    origin: (process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(','),
    credentials: true,
}));
// Raw body for Stripe webhooks (must be before express.json())
app.use('/api/billing/webhook', express_1.default.raw({ type: 'application/json' }));
app.use(express_1.default.json({ limit: '10mb' }));
app.use(express_1.default.urlencoded({ extended: true }));
// ─── Upload Directory ──────────────────────────────────────────────────────
const uploadDir = path_1.default.join(__dirname, '../uploads');
if (!fs_1.default.existsSync(uploadDir))
    fs_1.default.mkdirSync(uploadDir, { recursive: true });
// ─── Health Check ──────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
    res.json({
        status: 'ok',
        service: 'PerfDoctor AI Backend',
        version: '1.0.0',
        timestamp: new Date().toISOString(),
    });
});
// ─── API Routes ────────────────────────────────────────────────────────────
app.use('/api/auth', auth_routes_1.authRouter);
app.use('/api/scan', scan_routes_1.scanRouter);
app.use('/api/report', report_routes_1.reportRouter);
app.use('/api/billing', billing_routes_1.billingRouter);
// ─── 404 Handler ──────────────────────────────────────────────────────────
app.use((_req, res) => {
    res.status(404).json({ error: 'Route not found' });
});
// ─── Global Error Handler ─────────────────────────────────────────────────
app.use((err, _req, res, _next) => {
    console.error('[ERROR]', err.message);
    res.status(500).json({
        error: 'Internal server error',
        message: process.env.NODE_ENV === 'development' ? err.message : undefined,
    });
});
// ─── Start Server ─────────────────────────────────────────────────────────
app.listen(PORT, () => {
    console.log(`🩺 PerfDoctor AI Backend running on port ${PORT}`);
    console.log(`   Health: http://localhost:${PORT}/health`);
    console.log(`   Environment: ${process.env.NODE_ENV}`);
});
exports.default = app;
