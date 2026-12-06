import { afterEach, describe, it, expect } from 'vitest';
import { createServiceHarness } from './service-harness';
import { uploadIntent, digest } from './upload-fixture';
import { UploadService } from '../../server/sharing/uploads';
import { shareFile } from '../../src/memories/transfer';
import { readPublicationSource, initialSelection } from '../../src/sharing/source';
import { preparePublication } from '../../src/sharing/prepare';
const open: ReturnType<typeof createServiceHarness>[] = [];
afterEach(() => { for (const h of open.splice(0))
    h.close(); });
async function fixture(bytes = 3) {
    const h = createServiceHarness();
    open.push(h);
    h.env.SHARING_SITE_BYTES = String(1024 ** 3);
    const a = await h.login();
    const headers = { Origin: h.env.APP_ORIGIN!, Cookie: a.cookie, 'X-NextTime-CSRF': a.csrfToken, 'X-NextTime-Publisher': a.publisher.id };
    const service = new UploadService(h.env, { now: () => 1796536800 + elapsed });
    let elapsed = 0;
    const req = (body?: unknown, extra: Record<string, string> = {}) => new Request(h.env.APP_ORIGIN + '/test', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const intent = uploadIntent(a.publisher.id, bytes);
    const upload = await service.create(req(intent));
    const put = (n: number, data: Uint8Array, hash = digest(data)) => service.put(new Request(h.env.APP_ORIGIN + '/test', { method: 'PUT', headers: { ...headers, 'X-Content-SHA256': hash }, body: new Blob([data]) }), upload.uploadId, n);
    const clock = (seconds: number) => { elapsed += seconds; h.advanceTime(seconds); };
    return { h, a, headers, service, req, intent, upload, put, clock };
}
describe('publication upload transactions', () => {
    it('creates a new revision of a published share while preserving its current revision', async () => {
        const f = await fixture();
        f.h.sqlite.exec("UPDATE share_uploads SET state='pending_review'; UPDATE share_revisions SET state='approved',technical_check_version='synthetic',checked_at=1; UPDATE shares SET state='published',current_revision=1");
        const next = await f.service.create(f.req({ ...f.intent, idempotencyKey: crypto.randomUUID(), shareId: f.upload.shareId, baseRevision: 1, expectedControlVersion: 1 }));
        expect(next.revision).toBe(2);
        expect(f.h.sqlite.prepare('SELECT current_revision,state FROM shares').get()).toEqual({current_revision:1,state:'published'});
        await expect(f.service.create(f.req({ ...f.intent, idempotencyKey: crypto.randomUUID(), shareId: f.upload.shareId, baseRevision: 1, expectedControlVersion: 1 }))).rejects.toThrow('upload_conflict');
    });
    it('reserves the complete footprint once and rejects a changed idempotent intent', async () => {
        const f = await fixture();
        const again = await f.service.create(f.req(f.intent));
        expect(again.uploadId).toBe(f.upload.uploadId);
        const quota = f.h.sqlite.prepare("SELECT reserved_bytes,used_bytes FROM quota_accounts WHERE id='site'").get() as any;
        expect(quota.reserved_bytes).toBeGreaterThan(f.intent.bytes * 3);
        expect(quota.used_bytes).toBe(0);
        await expect(f.service.create(f.req({ ...f.intent, contentSha256: 'b'.repeat(64) }))).rejects.toThrow('idempotency_conflict');
        expect(f.h.sqlite.prepare('SELECT count(*) AS n FROM shares').get()).toEqual({ n: 1 });
    });
    it('confirms each chunk once, rejects conflicting bytes and completes without reading R2', async () => {
        const f = await fixture();
        await f.put(0, new Uint8Array(3));
        await f.put(0, new Uint8Array(3));
        await expect(f.put(0, new Uint8Array([1, 2, 3]))).rejects.toThrow('part_conflict');
        expect(f.h.objects.size).toBe(1);
        f.h.env.SHARING_MEDIA!.get = async () => { throw Error('complete must never read R2'); };
        const one = await f.service.complete(f.req({}), f.upload.uploadId);
        const two = await f.service.complete(f.req({}), f.upload.uploadId);
        expect(one.phase).toBe('checking');
        expect(two.jobId).toBe(one.jobId);
        expect(f.h.sqlite.prepare('SELECT count(*) AS n FROM job_outbox').get()).toEqual({ n: 1 });
    });
    it('rejects excess chunks, wrong lengths, bad hashes and incomplete completion', async () => {
        const f = await fixture();
        await expect(f.put(1, new Uint8Array(3))).rejects.toThrow('invalid_part');
        await expect(f.put(0, new Uint8Array(4))).rejects.toThrow('invalid_part_size');
        await expect(f.put(0, new Uint8Array(3), 'f'.repeat(64))).rejects.toThrow('digest_mismatch');
        await expect(f.service.complete(f.req({}), f.upload.uploadId)).rejects.toThrow('parts_incomplete');
        expect(f.h.objects.size).toBe(0);
    });
    it('cancels before a delayed PUT finishes and retains its charged bytes until safe deletion', async () => {
        const f = await fixture();
        let finish!: () => void, started!: () => void;
        const entered = new Promise<void>(r => started = r);
        const blocked = new Promise<void>(r => finish = r);
        const put = f.h.env.SHARING_MEDIA!.put;
        f.h.env.SHARING_MEDIA!.put = async (...args) => { started(); await blocked; return put(...args); };
        const pending = f.put(0, new Uint8Array(3));
        await entered;
        const cancelled = await f.service.cancel(f.req({}), f.upload.uploadId);
        expect(cancelled.phase).toBe('cancelled');
        expect(cancelled.cleanupPending).toBe(true);
        expect(f.h.sqlite.prepare("SELECT used_bytes FROM quota_accounts WHERE id='site'").get()).toEqual({ used_bytes: 3 });
        finish();
        await expect(pending).rejects.toThrow('upload_conflict');
        expect(f.h.objects.size).toBe(0);
        expect(f.h.sqlite.prepare("SELECT used_bytes,reserved_bytes FROM quota_accounts WHERE id='site'").get()).toEqual({ used_bytes: 0, reserved_bytes: 0 });
    });
    it('retains quota when object deletion fails, then retries cleanup idempotently', async () => {
        const f = await fixture();
        await f.put(0, new Uint8Array(3));
        const del = f.h.env.SHARING_MEDIA!.delete;
        f.h.env.SHARING_MEDIA!.delete = async () => { throw Error('offline'); };
        expect((await f.service.cancel(f.req({}), f.upload.uploadId)).cleanupPending).toBe(true);
        expect(f.h.sqlite.prepare("SELECT used_bytes FROM quota_accounts WHERE id='site'").get()).toEqual({ used_bytes: 3 });
        f.h.env.SHARING_MEDIA!.delete = del;
        expect((await f.service.cancel(f.req({}), f.upload.uploadId)).cleanupPending).toBe(false);
        expect((await f.service.cancel(f.req({}), f.upload.uploadId)).cleanupPending).toBe(false);
    });
    it('uses unique keys after an expired lease and never deletes the replacement chunk', async () => {
        const f = await fixture();
        let finish!: () => void, started!: () => void;
        const entered = new Promise<void>(r => started = r);
        const blocked = new Promise<void>(r => finish = r);
        const put = f.h.env.SHARING_MEDIA!.put;
        let calls = 0;
        f.h.env.SHARING_MEDIA!.put = async (...args) => { if (++calls === 1) {
            started();
            await blocked;
        } return put(...args); };
        const pending = f.put(0, new Uint8Array(3));
        await entered;
        await expect(f.put(0, new Uint8Array(3))).rejects.toThrow('part_busy');
        f.clock(301);
        await f.put(0, new Uint8Array(3));
        finish();
        await expect(pending).rejects.toThrow('upload_conflict');
        expect(f.h.objects.size).toBe(1);
        expect((await f.service.status(f.req(), f.upload.uploadId)).confirmedParts).toHaveLength(1);
        expect(f.h.sqlite.prepare("SELECT used_bytes FROM quota_accounts WHERE id='site'").get()).toEqual({ used_bytes: 3 });
    });
    it('rejects invalid consent and unknown private fields before creating storage records', async () => {
        const f = await fixture();
        for (const intent of [{ ...f.intent, idempotencyKey: crypto.randomUUID(), consentSha256: 'f'.repeat(64) }, { ...f.intent, idempotencyKey: crypto.randomUUID(), ownerId: 'forged' }, { ...f.intent, idempotencyKey: crypto.randomUUID(), view: { ...f.intent.view, privateNote: 'private' } }])
            await expect(f.service.create(f.req(intent))).rejects.toThrow();
        expect(f.h.sqlite.prepare('SELECT count(*) AS n FROM shares').get()).toEqual({ n: 1 });
    });
    it('enforces expiry and ownership but allows management after invitation revocation', async () => {
        const f = await fixture();
        const other = await f.h.login('other@example.test');
        const request = new Request(f.h.env.APP_ORIGIN + '/test', { headers: { Cookie: other.cookie } });
        await expect(f.service.status(request, f.upload.uploadId)).rejects.toThrow('not_found');
        f.h.sqlite.exec("UPDATE publisher_invites SET state='revoked'");
        await expect(f.put(0, new Uint8Array(3))).rejects.toThrow('publishing_not_allowed');
        expect((await f.service.status(f.req(), f.upload.uploadId)).phase).toBe('uploading');
        expect((await f.service.cancel(f.req({}), f.upload.uploadId)).phase).toBe('cancelled');
        const g = await fixture();
        g.clock(86400);
        await expect(g.put(0, new Uint8Array(3))).rejects.toThrow('upload_expired');
        expect((await g.service.status(g.req(), g.upload.uploadId)).phase).toBe('expired');
    });
    it('rolls back the share slot and reservation when quota is insufficient', async () => {
        const f = await fixture();
        f.h.sqlite.exec("UPDATE publisher_invites SET max_shares=1");
        await expect(f.service.create(f.req({ ...f.intent, idempotencyKey: crypto.randomUUID() }))).rejects.toThrow('share_limit');
        f.h.sqlite.exec("UPDATE publisher_invites SET max_shares=20,limit_bytes=1");
        await expect(f.service.create(f.req({ ...f.intent, idempotencyKey: crypto.randomUUID() }))).rejects.toThrow();
        expect(f.h.sqlite.prepare('SELECT count(*) AS n FROM share_uploads').get()).toEqual({ n: 1 });
        expect(f.h.sqlite.prepare('SELECT count(*) AS n FROM quota_ledger').get()).toEqual({ n: 1 });
    });
    it('keeps the production upload route closed even with upload configuration set', async () => {
        const f = await fixture();
        f.h.env.SHARING_UPLOADS_ENABLED = 'true';
        const response = await f.h.post('/api/share-uploads', f.intent, f.headers);
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({ error: 'uploads_unavailable' });
    });
    it('handles concurrent creates, chunk confirmation, completion and cancellation idempotently', async () => {
        const f = await fixture();
        const fresh = { ...f.intent, idempotencyKey: crypto.randomUUID() };
        const created = await Promise.all([f.service.create(f.req(fresh)), f.service.create(f.req(fresh))]);
        expect(created[0].uploadId).toBe(created[1].uploadId);
        const writes = await Promise.allSettled([f.put(0, new Uint8Array(3)), f.put(0, new Uint8Array(3))]);
        expect(writes.some(v => v.status === 'fulfilled')).toBe(true);
        for (const v of writes)
            if (v.status === 'rejected')
                expect(v.reason.message).toBe('part_busy');
        const completed = await Promise.all([f.service.complete(f.req({}), f.upload.uploadId), f.service.complete(f.req({}), f.upload.uploadId)]);
        expect(completed[0].jobId).toBe(completed[1].jobId);
        const cancelled = await Promise.all([f.service.cancel(f.req({}), f.upload.uploadId), f.service.cancel(f.req({}), f.upload.uploadId)]);
        expect(cancelled.every(v => v.phase === 'cancelled')).toBe(true);
    });
    it('rejects untrusted body length and stream overflow before allocating any object', async () => {
        const f = await fixture();
        const request = new Request(f.h.env.APP_ORIGIN + '/test', { method: 'PUT', headers: { ...f.headers, 'Content-Length': '3', 'X-Content-SHA256': digest(new Uint8Array(3)) }, body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array(2)); c.enqueue(new Uint8Array(2)); c.close(); } }), duplex: 'half' } as RequestInit);
        await expect(f.service.put(request, f.upload.uploadId, 0)).rejects.toThrow('invalid_part_size');
        expect(f.h.sqlite.prepare('SELECT count(*) AS n FROM storage_objects').get()).toEqual({ n: 0 });
    });
    it('does not release or delete an object with an unknown PUT outcome', async () => {
        const f = await fixture();
        const put = f.h.env.SHARING_MEDIA!.put;
        f.h.env.SHARING_MEDIA!.put = async (...args) => { await put(...args); throw Error('lost acknowledgement'); };
        await expect(f.put(0, new Uint8Array(3))).rejects.toThrow('part_write_uncertain');
        f.h.env.SHARING_MEDIA!.put = put;
        await f.put(0, new Uint8Array(3));
        expect(f.h.objects.size).toBe(2);
        expect(f.h.sqlite.prepare("SELECT used_bytes FROM quota_accounts WHERE id='site'").get()).toEqual({ used_bytes: 6 });
        const cancelled = await f.service.cancel(f.req({}), f.upload.uploadId);
        expect(cancelled.cleanupPending).toBe(true);
        expect(f.h.objects.size).toBe(1);
        expect(f.h.sqlite.prepare("SELECT used_bytes,reserved_bytes FROM quota_accounts WHERE id='site'").get()).toEqual({ used_bytes: 3, reserved_bytes: 0 });
    });
    it('rolls back allocations and the outbox if a conditional write changes zero rows', async () => {
        const f = await fixture();
        const reserve = f.h.sqlite.prepare('SELECT reserved_bytes FROM quota_ledger').get();
        f.h.sqlite.exec("CREATE TRIGGER drop_parts BEFORE INSERT ON upload_parts BEGIN SELECT RAISE(IGNORE); END");
        await expect(f.put(0, new Uint8Array(3))).rejects.toThrow('upload_conflict');
        expect(f.h.sqlite.prepare('SELECT count(*) AS n FROM storage_objects').get()).toEqual({ n: 0 });
        expect(f.h.sqlite.prepare('SELECT reserved_bytes FROM quota_ledger').get()).toEqual(reserve);
        f.h.sqlite.exec('DROP TRIGGER drop_parts');
        await f.put(0, new Uint8Array(3));
        f.h.sqlite.exec("CREATE TRIGGER drop_complete BEFORE UPDATE OF state ON share_uploads WHEN NEW.state='checking' BEGIN SELECT RAISE(IGNORE); END");
        await expect(f.service.complete(f.req({}), f.upload.uploadId)).rejects.toThrow('upload_conflict');
        expect(f.h.sqlite.prepare('SELECT count(*) AS n FROM processing_jobs').get()).toEqual({ n: 0 });
        expect(f.h.sqlite.prepare('SELECT state FROM share_revisions').get()).toEqual({ state: 'uploading' });
    });
    it('rejects revoked identity at confirmation and stale base/control versions without allocating a revision', async () => {
        const f = await fixture();
        const put = f.h.env.SHARING_MEDIA!.put;
        f.h.env.SHARING_MEDIA!.put = async (...args) => { await put(...args); f.h.sqlite.exec("UPDATE publisher_invites SET state='revoked'"); };
        await expect(f.put(0, new Uint8Array(3))).rejects.toThrow('upload_conflict');
        expect(f.h.objects.size).toBe(0);
        f.h.sqlite.exec("UPDATE publisher_invites SET state='active'");
        await expect(f.service.create(f.req({ ...f.intent, idempotencyKey: crypto.randomUUID(), shareId: f.upload.shareId, expectedControlVersion: 0 }))).rejects.toThrow('upload_conflict');
        expect(f.h.sqlite.prepare('SELECT count(*) AS n FROM share_revisions').get()).toEqual({ n: 1 });
    });
    it('rejects cross-account mutations and wrong CSRF without changing upload state', async () => {
        const f = await fixture();
        const b = await f.h.login('b@example.test');
        const request = (headers: Record<string, string>) => new Request(f.h.env.APP_ORIGIN + '/test', { method: 'POST', headers: { Origin: f.h.env.APP_ORIGIN!, 'Content-Type': 'application/json', ...headers }, body: '{}' });
        const headers = { Cookie: b.cookie, 'X-NextTime-CSRF': b.csrfToken, 'X-NextTime-Publisher': b.publisher.id };
        await expect(f.service.cancel(request(headers), f.upload.uploadId)).rejects.toThrow('not_found');
        await expect(f.service.complete(request(headers), f.upload.uploadId)).rejects.toThrow('not_found');
        await expect(f.service.put(request(headers), f.upload.uploadId, 0)).rejects.toThrow('not_found');
        await expect(f.service.cancel(request({ ...f.headers, 'X-NextTime-CSRF': 'bad' }), f.upload.uploadId)).rejects.toThrow('csrf_rejected');
        expect((await f.service.status(f.req(), f.upload.uploadId)).phase).toBe('uploading');
    });
    it('accepts the actual local preparation contract through upload and checking', async () => {
        const f = await fixture();
        const source = await readPublicationSource(await shareFile({ title: '真实格式合成回忆', date: '2026-12-06', location: '上海', songs: ['合成曲目'], links: [], note: '', fragments: [{ id: crypto.randomUUID(), title: '', text: '现场片段', time: '', place: '', link: '' }] }), new AbortController().signal);
        const selection = initialSelection(source);
        selection.publisher = { publisherId: f.a.publisher.id, displayName: '听歌的人', avatarAssetId: null };
        selection.fragmentIds = source.archive.manifest.content.private.content.memories[0].fragments.map((v: any) => v.id);
        const prepared = await preparePublication(source, selection, crypto.randomUUID(), new AbortController().signal);
        const u = await f.service.create(f.req({ ...f.intent, idempotencyKey: crypto.randomUUID(), bytes: prepared.file.size, view: prepared.preview, packageSha256: prepared.packageSha256, contentSha256: prepared.contentSha256, consentSha256: prepared.consentSha256 }));
        await f.service.put(new Request(f.h.env.APP_ORIGIN + '/test', { method: 'PUT', headers: { ...f.headers, 'X-Content-SHA256': prepared.packageSha256 }, body: prepared.file }), u.uploadId, 0);
        expect((await f.service.complete(f.req({}), u.uploadId)).phase).toBe('checking');
    });
    it('returns the same cancellation when two transactions read the old state together', async () => {
        const f = await fixture();
        await f.put(0, new Uint8Array(3));
        const batch = f.h.db.batch;
        let entered = 0, release!: () => void;
        const gate = new Promise<void>(r => release = r);
        f.h.db.batch = async (statements) => { if (entered < 2) {
            entered++;
            if (entered === 2)
                release();
            await gate;
        } return batch(statements); };
        const result = await Promise.all([f.service.cancel(f.req({}), f.upload.uploadId), f.service.cancel(f.req({}), f.upload.uploadId)]);
        expect(result.every(r => r.phase === 'cancelled' && !r.cleanupPending)).toBe(true);
    });
    it('rejects credential-bearing links in a declared view before storing it', async () => {
        const f = await fixture();
        await expect(f.service.create(f.req({ ...f.intent, idempotencyKey: crypto.randomUUID(), view: { ...f.intent.view, background: { ...f.intent.view.background, links: [{ title: 'private', 'url': 'https://example.com/?token=secret' }] } } }))).rejects.toThrow('invalid_intent');
    });
    it('bounds repeated uncertain writes even for a one-byte part', async () => {
        const f = await fixture(1);
        f.h.env.SHARING_MEDIA!.put = async () => { throw Error('uncertain'); };
        for (let n = 0; n < 3; n++)
            await expect(f.put(0, new Uint8Array(1))).rejects.toThrow('part_write_uncertain');
        await expect(f.put(0, new Uint8Array(1))).rejects.toThrow('part_attempts_exhausted');
        expect(f.h.sqlite.prepare('SELECT count(*) AS n FROM storage_objects').get()).toEqual({ n: 3 });
    });
});
