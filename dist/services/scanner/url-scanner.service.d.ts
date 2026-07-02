export interface LatencyResult {
    endpoint: string;
    method: string;
    p50: number;
    p95: number;
    p99: number;
    avg: number;
    statusCode: number;
    error?: string;
}
export interface SecurityCheck {
    hasHttps: boolean;
    hasHSTS: boolean;
    hasCSP: boolean;
    hasCORSWildcard: boolean;
    hasXFrameOptions: boolean;
    hasRateLimit: boolean;
    score: number;
}
export interface RawScanMetrics {
    baseUrl: string;
    discoveredEndpoints: string[];
    latencies: LatencyResult[];
    security: SecurityCheck;
    responseTime: number;
    isReachable: boolean;
    detectedStack: string[];
}
/**
 * URL Scanner — analyzes a live backend URL
 * 1. Checks reachability
 * 2. Discovers endpoints (via /swagger.json, /openapi.json, or common paths)
 * 3. Measures latency for each endpoint (10 runs each)
 * 4. Analyzes security headers
 */
export declare function scanUrl(baseUrl: string, onProgress?: (stage: string, pct: number) => void): Promise<RawScanMetrics>;
