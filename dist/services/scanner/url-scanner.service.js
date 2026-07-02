"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.scanUrl = scanUrl;
const axios_1 = __importDefault(require("axios"));
/**
 * URL Scanner — analyzes a live backend URL
 * 1. Checks reachability
 * 2. Discovers endpoints (via /swagger.json, /openapi.json, or common paths)
 * 3. Measures latency for each endpoint (10 runs each)
 * 4. Analyzes security headers
 */
async function scanUrl(baseUrl, onProgress) {
    const emit = (stage, pct) => onProgress?.(stage, pct);
    const normalizedUrl = baseUrl.replace(/\/$/, '');
    emit('checking_reachability', 5);
    // ── Step 1: Check if URL is reachable ──────────────────────────────────
    let isReachable = false;
    let detectedStack = [];
    try {
        const healthRes = await axios_1.default.get(normalizedUrl, {
            timeout: 10000,
            validateStatus: () => true,
        });
        isReachable = true;
        // Detect stack from response headers
        const serverHeader = String(healthRes.headers['server'] || '');
        const poweredBy = String(healthRes.headers['x-powered-by'] || '');
        if (poweredBy.toLowerCase().includes('express'))
            detectedStack.push('Express.js');
        if (serverHeader.toLowerCase().includes('nginx'))
            detectedStack.push('Nginx');
        if (serverHeader.toLowerCase().includes('apache'))
            detectedStack.push('Apache');
        if (poweredBy.toLowerCase().includes('php'))
            detectedStack.push('PHP');
        if (poweredBy.toLowerCase().includes('django'))
            detectedStack.push('Django');
    }
    catch {
        isReachable = false;
    }
    emit('discovering_endpoints', 15);
    // ── Step 2: Discover endpoints ──────────────────────────────────────────
    const discoveredEndpoints = [];
    const commonPaths = [
        '/health', '/api/health', '/status',
        '/api', '/api/v1', '/api/v2',
        '/users', '/api/users', '/api/auth',
        '/products', '/orders', '/api/products',
    ];
    const apiDocPaths = ['/swagger.json', '/openapi.json', '/api-docs', '/docs'];
    // Try to find OpenAPI spec first
    for (const docPath of apiDocPaths) {
        try {
            const res = await axios_1.default.get(`${normalizedUrl}${docPath}`, { timeout: 5000, validateStatus: () => true });
            if (res.status === 200 && res.data?.paths) {
                // Extract paths from OpenAPI spec
                const specPaths = Object.keys(res.data.paths);
                discoveredEndpoints.push(...specPaths.slice(0, 20).map(p => `${normalizedUrl}${p}`));
                break;
            }
        }
        catch { /* ignore */ }
    }
    // Fall back to common paths
    if (discoveredEndpoints.length === 0) {
        for (const p of commonPaths) {
            try {
                const res = await axios_1.default.get(`${normalizedUrl}${p}`, { timeout: 3000, validateStatus: () => true });
                if (res.status !== 404)
                    discoveredEndpoints.push(`${normalizedUrl}${p}`);
            }
            catch { /* ignore */ }
        }
    }
    emit('measuring_latency', 30);
    // ── Step 3: Measure latency for each endpoint ───────────────────────────
    const latencies = [];
    const endpointsToTest = discoveredEndpoints.slice(0, 10);
    for (const endpoint of endpointsToTest) {
        const times = [];
        let statusCode = 0;
        let error;
        for (let i = 0; i < 5; i++) {
            const start = Date.now();
            try {
                const res = await axios_1.default.get(endpoint, { timeout: 8000, validateStatus: () => true });
                statusCode = res.status;
                times.push(Date.now() - start);
            }
            catch (err) {
                error = err.message;
                times.push(8000);
            }
        }
        times.sort((a, b) => a - b);
        latencies.push({
            endpoint,
            method: 'GET',
            p50: times[Math.floor(times.length * 0.5)],
            p95: times[Math.floor(times.length * 0.95)] || times[times.length - 1],
            p99: times[Math.floor(times.length * 0.99)] || times[times.length - 1],
            avg: Math.round(times.reduce((a, b) => a + b, 0) / times.length),
            statusCode,
            error,
        });
    }
    emit('analyzing_security', 70);
    // ── Step 4: Security header analysis ────────────────────────────────────
    let security = {
        hasHttps: normalizedUrl.startsWith('https://'),
        hasHSTS: false,
        hasCSP: false,
        hasCORSWildcard: false,
        hasXFrameOptions: false,
        hasRateLimit: false,
        score: 0,
    };
    try {
        const secRes = await axios_1.default.get(normalizedUrl, { timeout: 5000, validateStatus: () => true });
        const h = secRes.headers;
        security.hasHSTS = !!h['strict-transport-security'];
        security.hasCSP = !!h['content-security-policy'];
        security.hasCORSWildcard = h['access-control-allow-origin'] === '*';
        security.hasXFrameOptions = !!h['x-frame-options'];
        security.hasRateLimit = !!h['x-ratelimit-limit'] || !!h['ratelimit-limit'];
        // Score calculation (0-100)
        let score = 0;
        if (security.hasHttps)
            score += 30;
        if (security.hasHSTS)
            score += 20;
        if (security.hasCSP)
            score += 20;
        if (!security.hasCORSWildcard)
            score += 15;
        if (security.hasXFrameOptions)
            score += 10;
        if (security.hasRateLimit)
            score += 5;
        security.score = score;
    }
    catch { /* ignore */ }
    emit('complete', 100);
    return {
        baseUrl: normalizedUrl,
        discoveredEndpoints,
        latencies,
        security,
        responseTime: latencies[0]?.avg || 0,
        isReachable,
        detectedStack,
    };
}
