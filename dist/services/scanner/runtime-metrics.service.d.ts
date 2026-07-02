/**
 * Runtime Metrics Scanner
 *
 * Attempts to extract runtime metrics (CPU, Memory, Event Loop Lag)
 * from standard observability endpoints (e.g. Prometheus /metrics,
 * Express Status Monitor, or Spring Boot Actuator).
 */
export interface RuntimeMetrics {
    metricsFound: boolean;
    source: string;
    memoryUsageMb?: number;
    cpuUsagePct?: number;
    eventLoopLagMs?: number;
    activeRequests?: number;
    dbConnections?: number;
}
export declare function scanRuntimeMetrics(baseUrl: string): Promise<RuntimeMetrics>;
