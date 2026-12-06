import canonicalize from 'canonicalize';
import { createHash } from 'node:crypto';
import type { PublicationView } from '../../shared/sharing/contracts';
export const digest = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');
export function uploadIntent(owner: string, bytes = 3) {
    const view: PublicationView = { title: '合成现场', summary: '', publisher: { publisherId: owner, displayName: '听歌的人', avatarAssetId: null }, event: { title: '合成演出', date: null, country: null, region: null, city: null, venue: null, type: null, association: null }, background: { artists: [], address: null, mapUrl: null, coordinates: null, startsAt: null, timeZone: null, originalType: null, status: 'completed', mode: 'offline', setlistStatus: 'unknown', songs: [], links: [], credits: [], authors: [] }, fragments: [], assets: [], coverAssetId: null, extraPreviewAssetIds: [], photoCount: 0, videoCount: 0, fragmentCount: 0, packageBytes: bytes };
    const packageSha256 = digest(new Uint8Array(bytes));
    const consent = { policyVersion: 'sharing-1', packageSha256, title: view.title, summary: view.summary, publisher: view.publisher, coverAssetId: null, extraPreviewAssetIds: [], eventAssociation: null };
    return { shareId: null as string | null, baseRevision: null as number | null, expectedControlVersion: 0, packageSha256, contentSha256: 'a'.repeat(64), bytes, consentSha256: digest(canonicalize(consent)!), policyVersion: 'sharing-1', view, idempotencyKey: crypto.randomUUID() };
}
