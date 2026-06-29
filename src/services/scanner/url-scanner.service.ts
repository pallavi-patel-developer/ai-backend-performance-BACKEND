/**
 * Enhanced Live URL Scanner
 *
 * Performs deep, black-box analysis of a live backend API.
 * Features:
 * - Reachability & Stack Detection
 * - Endpoint Discovery (Swagger / common paths)
 * - 10-run Performance Benchmarking per endpoint
 * - Security & Headers Analysis
 * - Compression, Auth, & Leakage Detection
 * - Response Size & Consistency Analysis
 * - Availability % Calculation
 */

import axios from 'axios';
import crypto from 'crypto';
import { RuntimeMetrics, scanRuntimeMetrics } from './runtime-metrics.service';

export interface LatencyResult {
  endpoint: string;
  method: string;
  p50: number;
  p95: number;
  p99: number;
  avg: number;
  statusCode: number;
  avgResponseSizeByte: number;
  isConsistent: boolean;
  error?: string;
}

export interface SecurityCheck {
  hasHttps: boolean;
  hasHSTS: boolean;
  hasCSP: boolean;
  hasCORSWildcard: boolean;
  hasXFrameOptions: boolean;
  hasRateLimit: boolean;
  serverInfoLeaked: boolean;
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
  
  // New metrics
  availabilityPct: number;
  apiHealthScore: number;
  compressionEnabled: boolean;
  authDetected: boolean;
  redirectChainLength: number;
  slowestEndpoints: LatencyResult[];
  runtimeMetrics?: RuntimeMetrics;
}

/**
 * URL Scanner — analyzes a live backend URL
 */
export async function scanUrl(
  baseUrl: string,
  onProgress?: (stage: string, pct: number) => void
): Promise<RawScanMetrics> {
  const emit = (stage: string, pct: number) => onProgress?.(stage, pct);
  const normalizedUrl = baseUrl.replace(/\/$/, '');

  emit('checking_reachability', 5);

  // ── Step 1: Check if URL is reachable & Stack Detection ────────────────
  let isReachable = false;
  let detectedStack: string[] = [];
  let compressionEnabled = false;
  let serverInfoLeaked = false;
  let authDetected = false;
  let redirectChainLength = 0;

  try {
    const healthRes = await axios.get(normalizedUrl, {
      timeout: 10000,
      validateStatus: () => true,
      maxRedirects: 5,
    });
    isReachable = true;

    // Detect redirect chain
    if (healthRes.request && healthRes.request._redirectable) {
      redirectChainLength = healthRes.request._redirectable._redirectCount || 0;
    }

    const h = healthRes.headers;
    const serverHeader = String(h['server'] || '');
    const poweredBy = String(h['x-powered-by'] || '');

    // Stack detection
    if (poweredBy.toLowerCase().includes('express')) detectedStack.push('Express.js');
    if (serverHeader.toLowerCase().includes('nginx')) detectedStack.push('Nginx');
    if (serverHeader.toLowerCase().includes('apache')) detectedStack.push('Apache');
    if (poweredBy.toLowerCase().includes('php')) detectedStack.push('PHP');
    if (poweredBy.toLowerCase().includes('django')) detectedStack.push('Django');

    // Leakage & Compression
    if (serverHeader || poweredBy) serverInfoLeaked = true;
    if (h['content-encoding'] === 'gzip' || h['content-encoding'] === 'br') compressionEnabled = true;

    // Auth detection
    if (h['www-authenticate'] || healthRes.status === 401 || healthRes.status === 403) {
      authDetected = true;
    }
  } catch {
    isReachable = false;
  }

  emit('discovering_endpoints', 15);

  // ── Step 2: Discover endpoints ──────────────────────────────────────────
  const discoveredEndpoints: string[] = [];
  const commonPaths = [
    '/health', '/api/health', '/status', '/ping',
    '/api', '/api/v1', '/api/v2',
    '/users', '/api/users', '/api/auth',
    '/products', '/orders', '/api/products',
  ];
  const apiDocPaths = ['/swagger.json', '/openapi.json', '/api-docs', '/docs/swagger.json'];

  // Try to find OpenAPI spec first
  for (const docPath of apiDocPaths) {
    try {
      const res = await axios.get(`${normalizedUrl}${docPath}`, { timeout: 5000, validateStatus: () => true });
      if (res.status === 200 && res.data?.paths) {
        const specPaths = Object.keys(res.data.paths);
        discoveredEndpoints.push(...specPaths.slice(0, 20).map(p => `${normalizedUrl}${p}`));
        break;
      }
    } catch { /* ignore */ }
  }

  // Fall back to common paths if no swagger found
  if (discoveredEndpoints.length === 0) {
    for (const p of commonPaths) {
      try {
        const res = await axios.get(`${normalizedUrl}${p}`, { timeout: 3000, validateStatus: () => true });
        if (res.status !== 404 && res.status !== 405) {
          discoveredEndpoints.push(`${normalizedUrl}${p}`);
        }
      } catch { /* ignore */ }
    }
  }

  // Ensure base URL is always tested
  if (discoveredEndpoints.length === 0) discoveredEndpoints.push(normalizedUrl);

  emit('measuring_latency', 30);

  // ── Step 3: Measure latency & consistency (10 runs per endpoint) ───────
  const latencies: LatencyResult[] = [];
  const endpointsToTest = [...new Set(discoveredEndpoints)].slice(0, 8); // Max 8 endpoints to keep scan fast

  let totalAvailabilityPings = 0;
  let successfulPings = 0;

  for (let i = 0; i < endpointsToTest.length; i++) {
    const endpoint = endpointsToTest[i];
    emit('measuring_latency', 30 + Math.floor((i / endpointsToTest.length) * 40)); // Progress 30% -> 70%

    const times: number[] = [];
    const sizes: number[] = [];
    const contentHashes = new Set<string>();
    
    let statusCode = 0;
    let error: string | undefined;

    // Run 10 times for accurate p95/p99
    for (let run = 0; run < 10; run++) {
      const start = Date.now();
      totalAvailabilityPings++;
      
      try {
        const res = await axios.get(endpoint, { 
          timeout: 8000, 
          validateStatus: () => true,
          responseType: 'text' 
        });
        
        times.push(Date.now() - start);
        statusCode = res.status;
        successfulPings++;
        
        const size = res.data ? Buffer.byteLength(String(res.data), 'utf8') : 0;
        sizes.push(size);
        
        // Track consistency (if first 3 runs return identical payload hashes)
        if (run < 3 && res.data) {
          contentHashes.add(crypto.createHash('md5').update(String(res.data)).digest('hex'));
        }

        // Auth detection via 401/403
        if (res.status === 401 || res.status === 403) authDetected = true;
      } catch (err: any) {
        error = err.message;
        times.push(8000); // Max penalty
      }
    }

    times.sort((a, b) => a - b);
    const avgSize = sizes.length > 0 ? Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length) : 0;
    
    latencies.push({
      endpoint,
      method: 'GET',
      p50: times[Math.floor(times.length * 0.5)],
      p95: times[Math.floor(times.length * 0.95)],
      p99: times[Math.floor(times.length * 0.99)],
      avg: Math.round(times.reduce((a, b) => a + b, 0) / times.length),
      statusCode,
      avgResponseSizeByte: avgSize,
      isConsistent: contentHashes.size === 1,
      error,
    });
  }

  emit('analyzing_security', 80);

  // ── Step 4: Security header analysis ────────────────────────────────────
  let security: SecurityCheck = {
    hasHttps: normalizedUrl.startsWith('https://'),
    hasHSTS: false,
    hasCSP: false,
    hasCORSWildcard: false,
    hasXFrameOptions: false,
    hasRateLimit: false,
    serverInfoLeaked,
    score: 0,
  };

  try {
    const secRes = await axios.get(normalizedUrl, { timeout: 5000, validateStatus: () => true });
    const h = secRes.headers;
    security.hasHSTS = !!h['strict-transport-security'];
    security.hasCSP = !!h['content-security-policy'];
    security.hasCORSWildcard = h['access-control-allow-origin'] === '*';
    security.hasXFrameOptions = !!h['x-frame-options'];
    security.hasRateLimit = !!h['x-ratelimit-limit'] || !!h['ratelimit-limit'] || !!h['retry-after'];
    
    if (secRes.status === 429) security.hasRateLimit = true;
  } catch { /* ignore */ }

  // ── Step 5: Score Calculations ──────────────────────────────────────────
  
  // Security Score
  let secScore = 0;
  if (security.hasHttps) secScore += 30;
  if (security.hasHSTS) secScore += 20;
  if (security.hasCSP) secScore += 20;
  if (!security.hasCORSWildcard) secScore += 15;
  if (security.hasXFrameOptions) secScore += 10;
  if (security.hasRateLimit) secScore += 15;
  if (security.serverInfoLeaked) secScore -= 10; // Penalty
  security.score = Math.max(0, Math.min(100, secScore));

  // Availability %
  const availabilityPct = totalAvailabilityPings > 0 
    ? Math.round((successfulPings / totalAvailabilityPings) * 100) 
    : 0;

  // API Health Score
  const avgSystemLatency = latencies.length > 0 
    ? latencies.reduce((sum, l) => sum + l.avg, 0) / latencies.length 
    : 0;
    
  let apiHealth = 100;
  if (avgSystemLatency > 1000) apiHealth -= 30;
  else if (avgSystemLatency > 500) apiHealth -= 15;
  else if (avgSystemLatency > 200) apiHealth -= 5;
  
  apiHealth -= (100 - availabilityPct); // Drop health by 1 for every 1% downtime
  apiHealth = Math.max(0, apiHealth);

  const slowestEndpoints = [...latencies].sort((a, b) => b.avg - a.avg).slice(0, 3);

  emit('scanning_runtime_metrics', 95);
  const runtimeMetrics = await scanRuntimeMetrics(normalizedUrl);

  emit('complete', 100);

  return {
    baseUrl: normalizedUrl,
    discoveredEndpoints,
    latencies,
    security,
    responseTime: avgSystemLatency,
    isReachable,
    detectedStack,
    
    // New metrics
    availabilityPct,
    apiHealthScore: apiHealth,
    compressionEnabled,
    authDetected,
    redirectChainLength,
    slowestEndpoints,
    runtimeMetrics,
  };
}
