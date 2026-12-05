import type { IdentityReceipt } from './diagnostics';

const storageKey = 'nexttime-cloudkit-redirect-test';
const maxAgeMs = 15 * 60 * 1000;
type StorageAccess = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Attempt = { build: string; startedAt: number; clientID: string; receipt: IdentityReceipt };

export function rememberRedirect(storage: StorageAccess, attempt: Attempt) {
  storage.setItem(storageKey, JSON.stringify(attempt));
}

export function takeRedirect(href: string, getStorage: () => StorageAccess, cleanURL: (path: string) => void, build: string, now: number) {
  const url = new URL(href);
  const tokens = url.searchParams.getAll('ckWebAuthToken');
  const sessions = url.searchParams.getAll('ckSession');
  if (!tokens.length && !sessions.length) return;

  cleanURL(url.pathname);
  const storage = getStorage();
  const saved = storage.getItem(storageKey);
  storage.removeItem(storageKey);
  const token = tokens[0] ?? sessions[0];
  if (!token?.trim() || tokens.length > 1 || sessions.length > 1 ||
      (tokens.length && sessions.length && tokens[0] !== sessions[0])) {
    throw Error('AUTH_INVALID_CALLBACK');
  }

  const attempt: Attempt | null = saved ? JSON.parse(saved) : null;
  if (!attempt || attempt.build !== build || !Number.isFinite(attempt.startedAt) ||
      now < attempt.startedAt || now - attempt.startedAt > maxAgeMs ||
      typeof attempt.clientID !== 'string' || !attempt.clientID || !attempt.receipt) {
    throw Error('AUTH_REDIRECT_NOT_PREPARED');
  }
  return { clientID: attempt.clientID, receipt: attempt.receipt, token };
}
