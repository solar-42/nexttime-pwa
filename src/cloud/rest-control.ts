import { validateAppleRedirect } from './auth';
import { IdentityDiagnostics, type IdentityReceipt } from './diagnostics';
type Config = { container: string; environment: string; apiToken: string; clientID: string };
const codes = new Set(['AUTHENTICATION_REQUIRED', 'AUTHENTICATION_FAILED', 'ACCESS_DENIED', 'BAD_REQUEST', 'INTERNAL_ERROR', 'SERVICE_UNAVAILABLE', 'THROTTLED']);

// A one-shot, read-only control independent of CloudKit JS and its auth store.
export class RestIdentityControl {
  private diagnostics: IdentityDiagnostics;
  constructor(private config: Config, publish: (rows: IdentityReceipt[]) => void, nativeFetch: typeof fetch = globalThis.fetch.bind(globalThis)) {
    this.diagnostics = new IdentityDiagnostics({ ...config, identityEndpoint: 'current' }, publish, nativeFetch);
  }
  private async request(token?: string, signal?: AbortSignal) {
    const url = new URL(`https://api.apple-cloudkit.com/database/1/${this.config.container}/${this.config.environment}/public/users/current`);
    url.searchParams.set('ckAPIToken', this.config.apiToken);
    url.searchParams.set('clientId', this.config.clientID);
    if (token) url.searchParams.set('ckWebAuthToken', token);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 20000);
    if (signal?.aborted) cancel(); else signal?.addEventListener('abort', cancel, { once: true });
    try {
      const response = await this.diagnostics.fetch(url.href, { method: 'GET', headers: { 'Content-Type': 'text/plain' }, credentials: 'same-origin', signal: controller.signal });
      const body: unknown = await response.json();
      if (controller.signal.aborted) throw Error('ABORTED');
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('CLOUD_RESPONSE_ERROR');
      return { ok: response.ok, body: body as Record<string, unknown> };
    } catch (error) {
      if (signal?.aborted) throw Error('AUTH_CANCELLED');
      if (timedOut) throw Error('AUTH_REQUEST_TIMEOUT');
      throw Error(error instanceof Error && error.message === 'CLOUD_RESPONSE_ERROR' ? 'CLOUD_RESPONSE_ERROR' : 'NETWORK_OR_RESPONSE_ERROR');
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
  }
  async prepare(signal?: AbortSignal): Promise<string> {
    this.diagnostics.begin();
    const { ok, body } = await this.request(undefined, signal);
    if (!ok && body.serverErrorCode === 'AUTHENTICATION_REQUIRED' && typeof body.redirectURL === 'string') return validateAppleRedirect(body.redirectURL);
    throw Error('AUTH_PREPARE_FAILED');
  }
  async verify(token: string, signal?: AbortSignal): Promise<boolean> {
    if (!token.trim()) throw Error('AUTH_INVALID_CALLBACK');
    this.diagnostics.stage = 'verifying';
    const { ok, body } = await this.request(token, signal);
    if (!ok) throw Error(codes.has(body.serverErrorCode as string) ? body.serverErrorCode as string : 'CLOUD_RESPONSE_ERROR');
    if (typeof body.userRecordName !== 'string' || !body.userRecordName.trim()) throw Error('AUTH_INVALID_IDENTITY');
    // Return only confirmation; discard identity and response tokens.
    return true;
  }
}
