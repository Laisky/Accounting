import { onCLS, onINP, onLCP, type Metric } from 'web-vitals';

// telemetry.ts is the ONLY frontend module (besides apiClient) allowed to talk to the
// network directly. It ships a strict, sanitized payload to POST /api/telemetry/client:
// no amounts, notes, account names, emails, tokens, or raw messages ever leave the client.
const ENDPOINT = '/api/v1/telemetry/client';
const VITALS_SAMPLE_RATE = 0.2;

type ErrorReport = { error: Error };

const staticRoutes = new Set([
  '/',
  '/home',
  '/accounts',
  '/record',
  '/reports',
  '/imports',
  '/me',
  '/me/profile',
  '/me/security',
  '/search',
  '/login',
  '/login/totp',
  '/register',
  '/register/verify',
  '/recover',
  '/recover/confirm',
]);
const dynamicRoutes: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/accounts\/[^/]+\/transactions$/, '/accounts/:accountId/transactions'],
  [/^\/reports\/[^/]+$/, '/reports/:dimension'],
  [/^\/subjects\/[^/]+\/edit$/, '/subjects/:subjectId/edit'],
  [/^\/subjects\/[^/]+$/, '/subjects/:subjectId'],
  [/^\/entries\/[^/]+\/edit$/, '/entries/:entryId/edit'],
  [/^\/entries\/[^/]+$/, '/entries/:entryId'],
];
const errorNames = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'URIError',
  'EvalError',
  'AggregateError',
  'AbortError',
]);

// generateEventId returns an opaque id; no error text or user data is involved.
function generateEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) => value.toString(16).padStart(2, '0')).join(
      '',
    );
  }
  return 'unavailable';
}

// Always use an application-defined template, never an arbitrary pathname segment.
function routePattern(pathname: string): string {
  if (staticRoutes.has(pathname)) return pathname;
  return dynamicRoutes.find(([pattern]) => pattern.test(pathname))?.[1] ?? 'unmatched';
}

// userAgentFamily returns a coarse browser family, never the full user-agent string.
function userAgentFamily(): string {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'edge';
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Chrome\//.test(ua)) return 'chrome';
  if (/Safari\//.test(ua)) return 'safari';
  return 'other';
}

// send delivers a payload without blocking navigation; sendBeacon is preferred.
function send(payload: Record<string, unknown>): void {
  try {
    const body = JSON.stringify(payload);
    if (typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }));
      return;
    }
    void fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Telemetry must never throw into application code.
  }
}

// reportClientError sends a sanitized error event and returns its event id.
export function reportClientError({ error }: ErrorReport): string {
  const eventId = generateEventId();
  send({
    kind: 'error',
    eventId,
    routePattern: routePattern(window.location.pathname),
    errorName: errorNames.has(error.name) ? error.name : 'Error',
    userAgentFamily: userAgentFamily(),
    timestamp: Date.now(),
  });
  return eventId;
}

// reportVital forwards one sampled Web Vital measurement.
function reportVital(metric: Metric): void {
  send({
    kind: 'vitals',
    metricName: metric.name,
    metricValue: Math.round(metric.value * 1000) / 1000,
    rating: metric.rating,
    navigationType: metric.navigationType ?? 'unknown',
    routePattern: routePattern(window.location.pathname),
    userAgentFamily: userAgentFamily(),
    timestamp: Date.now(),
  });
}

// installTelemetry wires window error handlers and sampled Web Vitals collection.
export function installTelemetry(): void {
  window.addEventListener('error', (event) => {
    reportClientError({ error: event.error instanceof Error ? event.error : new Error() });
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    reportClientError({ error: reason instanceof Error ? reason : new Error() });
  });

  if (Math.random() < VITALS_SAMPLE_RATE) {
    onLCP(reportVital);
    onINP(reportVital);
    onCLS(reportVital);
  }
}
