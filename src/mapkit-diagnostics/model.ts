export type OriginMatch = 'unrestricted' | 'exact' | 'hostname' | 'pattern' | 'mismatch' | 'unknown';
export interface TokenSummary {
  present: boolean; parseable: boolean; fingerprint: string | null; signatureVerified: false;
  algorithm: 'ES256' | 'other' | null; keyPresent: boolean; issuerPresent: boolean;
  scope: 'mapkit_js' | 'missing' | 'other'; originMatch: OriginMatch;
  time: 'expired' | 'future' | 'plausible' | 'unknown'; issuedAt: string | null; expiresAt: string | null;
}
function decodePart(part: string): Record<string, unknown> {
  const value = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid JWT');
  return value;
}
function timestamp(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const date = new Date(value * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
function matchOrigin(value: unknown, origin: string): OriginMatch {
  if (value === undefined) return 'unrestricted';
  if (typeof value !== 'string') return 'unknown';
  if (value === origin) return 'exact';
  if (value === new URL(origin).hostname) return 'hostname';
  // Patterns need Apple validation; a hostname claim is not an exact Origin match.
  if (value.includes('*')) return 'pattern';
  return 'mismatch';
}
export async function inspectToken(raw: string, origin: string): Promise<TokenSummary> {
  const token = raw.trim();
  const result: TokenSummary = { present: !!token, parseable: false, fingerprint: null, signatureVerified: false,
    algorithm: null, keyPresent: false, issuerPresent: false, scope: 'missing', originMatch: 'unknown',
    time: 'unknown', issuedAt: null, expiresAt: null };
  if (!token) return result;
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    result.fingerprint = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
  }
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts.every(Boolean)) return result;
    const header = decodePart(parts[0]); const payload = decodePart(parts[1]);
    result.parseable = true;
    result.algorithm = header.alg === 'ES256' ? 'ES256' : 'other';
    result.keyPresent = typeof header.kid === 'string' && !!header.kid;
    result.issuerPresent = typeof payload.iss === 'string' && !!payload.iss;
    result.scope = payload.scope === 'mapkit_js' ? 'mapkit_js' : payload.scope === undefined ? 'missing' : 'other';
    result.originMatch = matchOrigin(payload.origin, origin);
    result.issuedAt = timestamp(payload.iat); result.expiresAt = timestamp(payload.exp);
    const now = Date.now() / 1000;
    result.time = typeof payload.exp === 'number' && payload.exp <= now ? 'expired'
      : typeof payload.iat === 'number' && payload.iat > now ? 'future' : 'plausible';
  } catch { /* Malformed input is a diagnostic result, never a raw error message. */ }
  return result;
}

export interface NetworkRecord { host: string; kind: 'bootstrap' | 'sdk' | 'map-data'; status: number; ms: number; route?: 'cf-relay'; relayStatus?: number; relayColo?: string; relayError?: string }
export function networkRecord(raw: string, status: number, duration: number): NetworkRecord | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || !/(^|\.)apple-mapkit\.com$/.test(url.hostname)) return null;
    return { host: url.hostname, kind: url.pathname.includes('/bootstrap') ? 'bootstrap' : url.pathname.startsWith('/mk/') ? 'sdk' : 'map-data',
      status: Number.isInteger(status) && status >= 0 && status <= 599 ? status : 0,
      ms: Math.max(0, Math.round(Number.isFinite(duration) ? duration : 0)) };
  } catch { return null; }
}
const statuses = ['Initialized', 'Initializing', 'Unauthorized', 'InvalidToken', 'TooManyRequests', 'NetworkError', 'Unknown', 'Ready'] as const;
export function safeStatus(value: unknown): string {
  return typeof value === 'string' && (statuses as readonly string[]).includes(value) ? value : 'Other';
}
export interface Evidence {
  sdk: boolean; initialized: boolean; mapCreated: boolean; visual: 'pending' | 'visible' | 'blank';
  requests: NetworkRecord[]; csp: boolean; errorStatus?: string; timedOut?: boolean; inputError?: boolean;
}
export function classify(e: Evidence) {
  if (e.inputError) return 'invalid-token';
  if (e.requests.some(r => r.relayError)) return 'relay-error';
  if (e.requests.some(r => r.status === 401) || e.errorStatus === 'Unauthorized' || e.errorStatus === 'InvalidToken') return 'unauthorized';
  if (e.requests.some(r => r.status === 403)) return 'forbidden';
  if (e.requests.some(r => r.status === 429) || e.errorStatus === 'TooManyRequests') return 'rate-limited';
  if (e.csp) return 'csp';
  if (e.errorStatus) return 'sdk-error';
  if (!e.sdk) return 'sdk-unavailable';
  if (!e.mapCreated) return e.timedOut ? 'timeout' : 'initialization';
  if (e.visual === 'visible') return 'visible';
  if (e.visual === 'blank') return 'blank';
  return 'visual-pending';
}
