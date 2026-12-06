import canonicalize from 'canonicalize';
import type { ConsentBody, PublicationView } from '../../shared/sharing/contracts';
import { limits, POLICY_VERSION } from '../../shared/sharing/policy';
import { validatePublicLink } from '../../shared/sharing/links';
import { fail, jsonBody } from './errors';
export const PART_BYTES = 4 * 1024 ** 2;
// Conservative caps, independent of untrusted media counts. The processor must
// enforce these same output budgets before it is enabled (B4).
export const DERIVATIVE_BUDGET = 64 * 1024 ** 2, PROJECTION_BUDGET = 1024 ** 2, RETRY_BUDGET = 8 * 1024 ** 2;
export const uploadFootprint = (bytes: number) => 3 * bytes + DERIVATIVE_BUDGET + PROJECTION_BUDGET + RETRY_BUDGET;
export interface UploadIntent {
    shareId: string | null;
    baseRevision: number | null;
    expectedControlVersion: number;
    packageSha256: string;
    contentSha256: string;
    bytes: number;
    consentSha256: string;
    policyVersion: 'sharing-1';
    view: PublicationView;
    idempotencyKey: string;
}
export async function sha256(bytes: Uint8Array) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)), b => b.toString(16).padStart(2, '0')).join(''); }
export const jsonDigest = (value: unknown) => sha256(new TextEncoder().encode(canonicalize(value)!));
function exact(v: unknown, keys: string[]): asserts v is Record<string, any> { if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length !== keys.length || keys.some(k => !Object.hasOwn(v, k)))
    fail('invalid_intent', 400); }
function text(v: unknown, max: number, required = false): asserts v is string { if (typeof v !== 'string' || v.length > max || (required && !v.trim()) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v))
    fail('invalid_intent', 400); }
function nullable(v: unknown, max = 500) { if (v !== null)
    text(v, max); }
function integer(v: unknown, min: number, max: number): asserts v is number { if (!Number.isSafeInteger(v) || Number(v) < min || Number(v) > max)
    fail('invalid_intent', 400); }
function list(v: unknown, max: number): asserts v is any[] { if (!Array.isArray(v) || v.length > max)
    fail('invalid_intent', 400); }
function strings(v: unknown, max = 250, len = 2000) { list(v, max); v.forEach(x => text(x, len)); }
function ids(v: unknown, max: number) { strings(v, max, 200); if (new Set(v as any[]).size !== (v as any[]).length)
    fail('invalid_intent', 400); }
function url(v: unknown) { text(v, 3000, true); try {
    validatePublicLink(v);
}
catch {
    fail('invalid_intent', 400);
} }
function links(v: unknown) { list(v, 100); for (const link of v) {
    exact(link, ['title', 'url']);
    text(link.title, 500);
    url(link.url);
} }
function validateView(v: unknown, owner: string, bytes: number): asserts v is PublicationView {
    exact(v, ['title', 'summary', 'publisher', 'event', 'background', 'fragments', 'assets', 'coverAssetId', 'extraPreviewAssetIds', 'photoCount', 'videoCount', 'fragmentCount', 'packageBytes']);
    text(v.title, 160, true);
    text(v.summary, 500);
    exact(v.publisher, ['publisherId', 'displayName', 'avatarAssetId']);
    if (v.publisher.publisherId !== owner)
        fail('account_changed', 409);
    text(v.publisher.displayName, 60, true);
    nullable(v.publisher.avatarAssetId, 200);
    exact(v.event, ['title', 'date', 'country', 'region', 'city', 'venue', 'type', 'association']);
    text(v.event.title, 500, true);
    for (const k of ['date', 'country', 'region', 'city', 'venue', 'type'])
        nullable(v.event[k]);
    if (v.event.association !== null) {
        exact(v.event.association, ['datasetId', 'recordId', 'revision']);
        if (v.event.association.datasetId !== 'fddm')
            fail('invalid_intent', 400);
        text(v.event.association.recordId, 200, true);
        integer(v.event.association.revision, 1, Number.MAX_SAFE_INTEGER);
    }
    const b = v.background;
    exact(b, ['artists', 'address', 'mapUrl', 'coordinates', 'startsAt', 'timeZone', 'originalType', 'status', 'mode', 'setlistStatus', 'songs', 'links', 'credits', 'authors']);
    for (const k of ['address', 'coordinates', 'startsAt', 'timeZone', 'originalType'])
        nullable(b[k]);
    if (b.mapUrl !== null)
        url(b.mapUrl);
    for (const k of ['status', 'mode', 'setlistStatus'])
        text(b[k], 100, true);
    for (const k of ['artists', 'songs', 'credits', 'authors'])
        strings(b[k]);
    links(b.links);
    list(v.assets, limits.photos + limits.videos);
    const assets = new Map<string, {
        kind: string;
    }>();
    let photos = 0, videos = 0, total = 0, pixels = 0;
    for (const a of v.assets) {
        exact(a, ['id', 'kind', 'mimeType', 'bytes', 'width', 'height', 'description', 'credits']);
        text(a.id, 200, true);
        if (assets.has(a.id))
            fail('invalid_intent', 400);
        assets.set(a.id, a as {
            kind: string;
        });
        if (a.kind === 'photo') {
            photos++;
            if (!['image/jpeg', 'image/png'].includes(a.mimeType))
                fail('invalid_intent', 400);
            integer(a.bytes, 1, limits.photoBytes);
        }
        else if (a.kind === 'video') {
            videos++;
            if (a.mimeType !== 'video/mp4')
                fail('invalid_intent', 400);
            integer(a.bytes, 1, limits.videoBytes);
        }
        else
            fail('invalid_intent', 400);
        for (const k of ['width', 'height'])
            if (a[k] !== null)
                integer(a[k], 1, limits.side);
        if (a.width !== null && a.height !== null) {
            if (a.width * a.height > limits.pixels)
                fail('invalid_intent', 400);
            pixels += a.width * a.height;
        }
        total += a.bytes;
        text(a.description, 500);
        strings(a.credits);
    }
    if (photos > limits.photos || videos > limits.videos || total > bytes || pixels > limits.totalPixels)
        fail('invalid_intent', 400);
    const reference = (id: unknown, photo = false) => { text(id, 200, true); if (!assets.has(id) || (photo && assets.get(id)?.kind !== 'photo'))
        fail('invalid_intent', 400); };
    if (v.publisher.avatarAssetId !== null)
        reference(v.publisher.avatarAssetId, true);
    if (v.coverAssetId !== null)
        reference(v.coverAssetId);
    ids(v.extraPreviewAssetIds, 3);
    v.extraPreviewAssetIds.forEach((id: unknown) => reference(id, true));
    list(v.fragments, limits.fragments);
    const fragments = new Set<string>();
    for (const f of v.fragments) {
        exact(f, ['id', 'title', 'text', 'dateTime', 'timeZone', 'stage', 'place', 'assetIds', 'captions', 'links', 'credits']);
        text(f.id, 200, true);
        if (fragments.has(f.id))
            fail('invalid_intent', 400);
        fragments.add(f.id);
        text(f.title, 500);
        text(f.text, 20000);
        nullable(f.dateTime);
        nullable(f.timeZone);
        nullable(f.place);
        text(f.stage, 100);
        ids(f.assetIds, 110);
        f.assetIds.forEach((id: unknown) => reference(id));
        list(f.captions, 110);
        const captions = new Set();
        for (const c of f.captions) {
            exact(c, ['assetId', 'text']);
            reference(c.assetId);
            if (!f.assetIds.includes(c.assetId) || captions.has(c.assetId))
                fail('invalid_intent', 400);
            captions.add(c.assetId);
            text(c.text, 2000);
        }
        links(f.links);
        strings(f.credits);
    }
    if (v.photoCount !== photos || v.videoCount !== videos || v.fragmentCount !== v.fragments.length || v.packageBytes !== bytes)
        fail('invalid_intent', 400);
}
export async function readUploadIntent(request: Request, owner: string): Promise<UploadIntent> {
    const v = await jsonBody(request, ['shareId', 'baseRevision', 'expectedControlVersion', 'packageSha256', 'contentSha256', 'bytes', 'consentSha256', 'policyVersion', 'view', 'idempotencyKey'], 1024 ** 2);
    if (v.shareId !== null) {
        text(v.shareId, 36, true);
        if (!/^[a-f0-9-]{36}$/.test(v.shareId))
            fail('invalid_intent', 400);
    }
    if (v.baseRevision !== null)
        integer(v.baseRevision, 1, Number.MAX_SAFE_INTEGER);
    integer(v.expectedControlVersion, 0, Number.MAX_SAFE_INTEGER - 1);
    if (v.shareId === null && (v.baseRevision !== null || v.expectedControlVersion !== 0))
        fail('invalid_intent', 400);
    integer(v.bytes, 1, limits.packageBytes);
    for (const key of ['packageSha256', 'contentSha256', 'consentSha256'])
        if (typeof v[key] !== 'string' || !/^[a-f0-9]{64}$/.test(v[key]))
            fail('invalid_intent', 400);
    text(v.idempotencyKey, 100, true);
    if (!/^[A-Za-z0-9_-]{16,100}$/.test(v.idempotencyKey))
        fail('invalid_intent', 400);
    if (v.policyVersion !== POLICY_VERSION)
        fail('policy_changed', 409);
    validateView(v.view, owner, v.bytes);
    const consent: ConsentBody = { policyVersion: POLICY_VERSION, packageSha256: v.packageSha256 as string, title: v.view.title, summary: v.view.summary, publisher: v.view.publisher, coverAssetId: v.view.coverAssetId, extraPreviewAssetIds: v.view.extraPreviewAssetIds, eventAssociation: v.view.event.association };
    if (await jsonDigest(consent) !== v.consentSha256)
        fail('consent_mismatch', 400);
    return v as unknown as UploadIntent;
}
