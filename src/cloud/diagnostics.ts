export type IdentityReceipt = {
  attempt: number; request: number; stage: 'preparing' | 'verifying' | 'session';
  endpoint: 'caller' | 'current';
  startedAt: string; elapsedMs: number; status: number | null;
  sessionSent: boolean; sessionParameterCount: number; clientMatches: boolean; apiTokenMatches: boolean;
  replacementSessionVisible?: boolean; replacementDiffers?: boolean;
  appleRequestID?: string; errorCode?: string;
};
type Config = { container: string; environment: string; apiToken: string; clientID: string; identityEndpoint?: 'caller' | 'current' };
const safeID = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) ? value : undefined;
const errorCodes = new Set(['AUTHENTICATION_REQUIRED', 'AUTHENTICATION_FAILED', 'ACCESS_DENIED', 'BAD_REQUEST', 'INTERNAL_ERROR', 'SERVICE_UNAVAILABLE', 'THROTTLED', 'NOT_FOUND']);

// Read only a small clone, without holding up the SDK or consuming its response.
async function errorSummary(response: Response) {
  const reader = response.clone().body?.getReader();
  if (!reader) return {};
  let bytes = 0; let body = ''; const decoder = new TextDecoder();
  const timer = setTimeout(() => { void reader.cancel().catch(() => {}); }, 1500);
  try {
    while (true) {
      const chunk = await reader.read(); if (chunk.done) break;
      bytes += chunk.value.byteLength; if (bytes > 16384) return {};
      body += decoder.decode(chunk.value, { stream: true });
    }
    const parsed = JSON.parse(body + decoder.decode());
    return { appleRequestID: safeID(parsed?.uuid), errorCode: errorCodes.has(parsed?.serverErrorCode) ? parsed.serverErrorCode as string : undefined };
  } catch { return {}; }
  finally { clearTimeout(timer); void reader.cancel().catch(() => {}); }
}

export class IdentityDiagnostics {
  stage: IdentityReceipt['stage'] = 'preparing';
  private attempt = 0;
  private request = 0;
  private rows: IdentityReceipt[] = [];
  constructor(private config: Config, private publish: (rows: IdentityReceipt[]) => void, private nativeFetch: typeof fetch = globalThis.fetch.bind(globalThis)) {}
  begin() { this.attempt++; this.request = 0; this.rows = []; this.stage = 'preparing'; this.emit(); }
  private emit() { try { this.publish(this.rows.map(row => ({ ...row }))); } catch { /* Diagnostics must not affect authentication. */ } }
  fetch: typeof fetch = async (input, init) => {
    let url: URL;
    try { url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url); }
    catch { return this.nativeFetch(input, init); }
    const endpoint = this.config.identityEndpoint ?? 'caller';
    const path = `/database/1/${this.config.container}/${this.config.environment}/public/users/${endpoint}`;
    if (url.origin !== 'https://api.apple-cloudkit.com' || url.pathname !== path) return this.nativeFetch(input, init);
    const attempt = this.attempt; const start = performance.now();
    const sent = url.searchParams.get('ckWebAuthToken');
    const row: IdentityReceipt = {
      attempt, request: ++this.request, stage: this.stage, endpoint, startedAt: new Date().toISOString(), elapsedMs: 0, status: null,
      sessionSent: Boolean(sent), sessionParameterCount: url.searchParams.getAll('ckWebAuthToken').length,
      clientMatches: url.searchParams.get('clientId') === this.config.clientID,
      apiTokenMatches: url.searchParams.get('ckAPIToken') === this.config.apiToken,
    };
    // Preserve the first request of an attempt; never replace it with a retry.
    if (this.rows.length < 12) this.rows.push(row);
    const emit = () => { if (attempt === this.attempt) this.emit(); };
    emit();
    let response: Response;
    try { response = await this.nativeFetch(input, init); }
    catch (error) { row.elapsedMs = Math.round(performance.now() - start); row.errorCode = 'NETWORK_ERROR'; emit(); throw error; }
    row.status = response.status; row.elapsedMs = Math.round(performance.now() - start);
    row.appleRequestID = safeID(response.headers.get('x-apple-request-uuid'));
    const replacement = response.headers.get('x-apple-cloudkit-web-auth-token');
    row.replacementSessionVisible = Boolean(replacement);
    if (replacement) row.replacementDiffers = replacement !== sent;
    emit();
    if (!response.ok) void errorSummary(response).then(summary => {
      row.appleRequestID ??= summary.appleRequestID; row.errorCode = summary.errorCode; emit();
    }).catch(() => {});
    return response;
  };
}
