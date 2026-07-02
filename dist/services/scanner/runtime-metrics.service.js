"use strict";
/**
 * Runtime Metrics Scanner
 *
 * Attempts to extract runtime metrics (CPU, Memory, Event Loop Lag)
 * from standard observability endpoints (e.g. Prometheus /metrics,
 * Express Status Monitor, or Spring Boot Actuator).
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.scanRuntimeMetrics = scanRuntimeMetrics;
const axios_1 = __importDefault(require("axios"));
const COMMON_METRICS_PATHS = [
    '/metrics',
    '/api/metrics',
    '/actuator/prometheus',
    '/status',
    '/health/metrics'
];
async function scanRuntimeMetrics(baseUrl) {
    const normalizedUrl = baseUrl.replace(/\/$/, '');
    for (const path of COMMON_METRICS_PATHS) {
        try {
            const res = await axios_1.default.get(`${normalizedUrl}${path}`, {
                timeout: 3000,
                validateStatus: () => true,
                responseType: 'text'
            });
            if (res.status === 200 && typeof res.data === 'string') {
                const parsed = parsePrometheusMetrics(res.data);
                if (parsed.metricsFound) {
                    parsed.source = `${normalizedUrl}${path}`;
                    return parsed;
                }
            }
            // Check for JSON based metrics (Actuator/Express Status Monitor)
            if (res.status === 200 && typeof res.data === 'object') {
                const parsed = parseJsonMetrics(res.data);
                if (parsed.metricsFound) {
                    parsed.source = `${normalizedUrl}${path}`;
                    return parsed;
                }
            }
        }
        catch {
            // Ignore errors for individual paths
        }
    }
    return { metricsFound: false, source: 'none' };
}
function parsePrometheusMetrics(data) {
    const result = { metricsFound: false, source: 'prometheus' };
    const lines = data.split('\\n');
    for (const line of lines) {
        if (line.startsWith('#'))
            continue;
        // Memory parsing (Node.js heap or generic container memory)
        if (line.startsWith('nodejs_heap_space_size_used_bytes') || line.startsWith('process_resident_memory_bytes')) {
            const val = parseFloat(line.split(' ')[1]);
            if (!isNaN(val)) {
                result.memoryUsageMb = Math.round(val / 1024 / 1024);
                result.metricsFound = true;
            }
        }
        // CPU parsing
        if (line.startsWith('process_cpu_seconds_total')) {
            const val = parseFloat(line.split(' ')[1]);
            if (!isNaN(val)) {
                result.cpuUsagePct = val > 0 ? Number((val * 100).toFixed(1)) : 0; // Rough approximation
                result.metricsFound = true;
            }
        }
        // Event loop lag
        if (line.startsWith('nodejs_eventloop_lag_seconds')) {
            const val = parseFloat(line.split(' ')[1]);
            if (!isNaN(val)) {
                result.eventLoopLagMs = Number((val * 1000).toFixed(2));
                result.metricsFound = true;
            }
        }
    }
    return result;
}
function parseJsonMetrics(data) {
    const result = { metricsFound: false, source: 'json' };
    if (data.mem || data.memory) {
        const mem = data.mem || data.memory;
        if (mem.rss || mem.heapUsed) {
            result.memoryUsageMb = Math.round((mem.heapUsed || mem.rss) / 1024 / 1024);
            result.metricsFound = true;
        }
    }
    if (data.cpu !== undefined) {
        result.cpuUsagePct = Number(data.cpu);
        result.metricsFound = true;
    }
    if (data.lag !== undefined || data.eventLoopLag !== undefined) {
        result.eventLoopLagMs = Number(data.lag || data.eventLoopLag);
        result.metricsFound = true;
    }
    return result;
}
