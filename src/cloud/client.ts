import { cloudErrorCode, decodeProbe, encodeProbe, PROBE_ID, PROBE_ZONE, SessionFence, type ProbeValue } from './protocol';
import { authRequest, openAppleSignIn, validateAppleRedirect } from './auth';
import { IdentityDiagnostics, type IdentityReceipt } from './diagnostics';

type Response = { hasErrors?: boolean; errors?: Array<{ serverErrorCode?: string }>; records?: unknown[]; zones?: unknown[] };
interface Database {
  fetchRecords(ids: string[], options: object): Promise<Response>;
  saveRecords(records: unknown[], options: object): Promise<Response>;
  saveRecordZones(zones: unknown[]): Promise<Response>;
}
interface Identity { userRecordName: string }
interface Container {
  privateCloudDatabase: Database;
  signOut(): void;
  fetchCurrentUserIdentity(): Promise<Identity>;
}
interface SDK { configure(config: object): void; getDefaultContainer(): Container }
declare global { interface Window { CloudKit?: SDK } }
export type AuthPhase = 'idle' | 'preparing' | 'ready' | 'waiting' | 'verifying' | 'connected';

let sdkPromise: Promise<SDK> | undefined;
export function loadSDK(): Promise<SDK> {
  if (window.CloudKit) return Promise.resolve(window.CloudKit);
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => { script.remove(); sdkPromise = undefined; reject(Error('SDK_TIMEOUT')); }, 20000);
    script.src = 'https://cdn.apple-cloudkit.com/ck/2/cloudkit.js'; script.async = true;
    script.onload = () => { clearTimeout(timeout); if (window.CloudKit) resolve(window.CloudKit); else { sdkPromise = undefined; reject(Error('SDK_UNAVAILABLE')); } };
    script.onerror = () => { clearTimeout(timeout); script.remove(); sdkPromise = undefined; reject(Error('SDK_UNAVAILABLE')); };
    document.head.append(script);
  });
  return sdkPromise;
}

export class CloudProbeClient {
  // SDK.configure generates a new clientID unless supplied. Preserve the
  // authentication request's client identity when installing its returned token.
  private readonly clientID = crypto.randomUUID();
  private container?: Container;
  private account?: string;
  private fence = new SessionFence();
  private sdk?: SDK;
  private redirect?: string;
  private authController?: AbortController;
  private diagnostics: IdentityDiagnostics;
  constructor(private onIdentity: (connected: boolean) => void, private onAuthPhase: (phase: AuthPhase) => void = () => {}, onReceipt: (rows: IdentityReceipt[]) => void = () => {}) {
    this.diagnostics = new IdentityDiagnostics({ container: import.meta.env.VITE_CLOUDKIT_CONTAINER,
      environment: import.meta.env.VITE_CLOUDKIT_ENVIRONMENT, apiToken: import.meta.env.VITE_CLOUDKIT_API_TOKEN, clientID: this.clientID }, onReceipt);
  }
  private configure(token?: string) {
    this.sdk!.configure({ services: { fetch: this.diagnostics.fetch }, containers: [{ containerIdentifier: import.meta.env.VITE_CLOUDKIT_CONTAINER, clientID: this.clientID,
      environment: import.meta.env.VITE_CLOUDKIT_ENVIRONMENT,
      apiTokenAuth: { apiToken: import.meta.env.VITE_CLOUDKIT_API_TOKEN, persist: false,
        ...(token ? { ckWebAuthToken: token } : {}) } }] });
    return this.sdk!.getDefaultContainer();
  }
  async connect() {
    // Supersede any earlier connection or sign-in before starting a new attempt.
    this.cancelSignIn();
    const epoch = this.fence.capture();
    this.diagnostics.begin();
    this.onAuthPhase('preparing');
    this.redirect = undefined;
    const sdk = this.sdk ?? await loadSDK();
    this.fence.assert(epoch);
    this.sdk = sdk;
    if (!this.container) this.container = this.configure();
    try {
      const identity = await authRequest(this.container.fetchCurrentUserIdentity());
      this.fence.assert(epoch);
      this.setIdentity(identity);
      this.onAuthPhase('connected');
      return false;
    } catch (error) {
      this.fence.assert(epoch);
      this.setIdentity(null);
      const e = error as { serverErrorCode?: string; redirectURL?: string };
      if (e.serverErrorCode !== 'AUTHENTICATION_REQUIRED' || typeof e.redirectURL !== 'string') throw error;
      this.redirect = validateAppleRedirect(e.redirectURL);
      this.onAuthPhase('ready');
      return true;
    }
  }
  async signIn() {
    if (!this.redirect || !this.sdk) throw Error('AUTH_PREPARE_REQUIRED');
    if (this.authController) throw Error('AUTH_IN_PROGRESS');
    const controller = new AbortController(); this.authController = controller;
    const epoch = this.fence.capture();
    let candidate: Container | undefined;
    try {
      this.onAuthPhase('waiting');
      const token = await openAppleSignIn(this.redirect, controller.signal);
      this.fence.assert(epoch);
      this.onAuthPhase('verifying');
      this.diagnostics.stage = 'verifying';
      candidate = this.configure(token);
      const identity = await authRequest(candidate.fetchCurrentUserIdentity(), controller.signal);
      this.fence.assert(epoch);
      if (!identity?.userRecordName) throw Error('AUTH_INVALID_IDENTITY');
      this.container = candidate; this.setIdentity(identity); this.redirect = undefined;
      this.onAuthPhase('connected');
    } catch (error) {
      candidate?.signOut();
      throw error;
    } finally { if (this.authController === controller) this.authController = undefined; }
  }
  cancelSignIn() {
    this.authController?.abort(); this.fence.invalidate();
  }
  signOut() {
    this.cancelSignIn(); this.container?.signOut(); this.container = undefined;
    this.redirect = undefined; this.setIdentity(null);
    this.onAuthPhase('idle');
  }
  private setIdentity(identity: Identity | null) {
    const account = identity?.userRecordName;
    if (this.account !== account) { this.fence.invalidate(); this.account = account; }
    this.onIdentity(Boolean(account));
  }
  private async withSession<T>(operation: (db: Database, epoch: number) => Promise<T>): Promise<T> {
    if (!this.container || !this.account) throw Error('AUTHENTICATION_REQUIRED');
    const epoch = this.fence.capture();
    this.diagnostics.stage = 'session';
    try {
      const identity = await this.container.fetchCurrentUserIdentity();
      this.fence.assert(epoch);
      if (identity.userRecordName !== this.account) throw Error('ACCOUNT_CHANGED');
      return await operation(this.container.privateCloudDatabase, epoch);
    } catch (error) {
      // A late failure belongs to its original account, never the current one.
      this.fence.assert(epoch);
      const code = cloudErrorCode(error);
      if (code === 'AUTHENTICATION_REQUIRED' || code === 'AUTHENTICATION_FAILED' || code === 'ACCOUNT_CHANGED') this.signOut();
      throw error;
    }
  }
  private check(response: Response) {
    if (response.hasErrors || response.errors?.length) throw response.errors?.[0] ?? Error('PARTIAL_FAILURE');
  }
  async read() {
    return this.withSession(async (db, epoch) => {
      const response = await db.fetchRecords([PROBE_ID], { zoneID: { zoneName: PROBE_ZONE } });
      this.fence.assert(epoch);
      if (response.errors?.length === 1 && response.errors[0]?.serverErrorCode === 'NOT_FOUND' && !response.records?.length) return null;
      this.check(response);
      if (response.records?.length !== 1) throw Error('INVALID_RECEIPT');
      return decodeProbe(response.records[0]);
    });
  }
  async save(value: ProbeValue, tag?: string) {
    return this.withSession(async (db, epoch) => {
      const zoneResponse = await db.saveRecordZones([{ zoneID: { zoneName: PROBE_ZONE } }]);
      this.fence.assert(epoch); this.check(zoneResponse);
      const revision = crypto.randomUUID().toUpperCase();
      const response = await db.saveRecords([encodeProbe(value, revision, tag)], { zoneID: { zoneName: PROBE_ZONE }, atomic: true });
      this.fence.assert(epoch); this.check(response);
      if (response.records?.length !== 1) throw Error('INVALID_RECEIPT');
      const decoded = decodeProbe(response.records[0]);
      if (!decoded.tag || decoded.revision !== revision || JSON.stringify(decoded.value) !== JSON.stringify(value)) throw Error('INVALID_RECEIPT');
      return decoded;
    });
  }
}
